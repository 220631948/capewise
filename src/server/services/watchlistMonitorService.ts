/**
 * ============================================================
 * FILE: src/server/services/watchlistMonitorService.ts
 * PURPOSE:
 *   Server-side spatial watchlist monitoring service that polls live City of
 *   Cape Town Building Plan Approvals and Property/Zoning FeatureServers
 *   within a watchlist's validated EPSG:4326 bounding box, computes
 *   deterministic SHA-256 change hashes persisted in
 *   `watchlist_monitor_state/{watchlistId}`, and writes deduplicated unread
 *   `match_logs` entries via Firebase Admin SDK with source provenance.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 bounding boxes via coordinateGuards (rejecting
 *     degenerate, out-of-range, and Null-Island extents).
 *   - Enforce ownerUid scoping and verify `/users/{ownerUid}.tenantId` before
 *     attaching tenantId or matching tenant-scoped erfs.
 *   - Query CoCT Building Plan Approvals via developmentPrecedentService and
 *     CoCT Property/Zoning via arcGisQuery using esriGeometryEnvelope
 *     (inSR=4326, outSR=4326) with an 8-second upstream timeout.
 *   - Persist per-watchlist change hashes in `watchlist_monitor_state/{watchlistId}`
 *     so repeated runs with unchanged upstream records create zero duplicates.
 *   - Support single-user on-demand runs and bounded cursor-paginated batch runs.
 *
 * ARCHITECTURE ROLE:
 *   Domain orchestration layer invoked by `src/server/routes/watchlistMonitorRoutes.ts`.
 *
 * KEY ELEMENTS:
 *   - runUserWatchlistMonitor()
 *   - runBatchWatchlistMonitor()
 *   - createFirestoreWatchlistMonitorStore()
 *   - WatchlistMonitorValidationError / WatchlistMonitorForbiddenError / WatchlistMonitorNotFoundError
 *
 * DEPENDENCIES:
 *   - node:crypto (createHash)
 *   - firebase-admin/firestore (Firestore type)
 *   - ../../utils/coordinateGuards (validateWgs84Bbox, Wgs84Bbox)
 *   - ../../services/planning/developmentPrecedentService (queryBuildingPlanApprovalsInBbox)
 *   - ../../agent-core/tools/arcGisQuery (COCT_FEATURE_ENDPOINTS, queryFeatureServer)
 *
 * DATA FLOW:
 *   Input:  authenticated ownerUid (or batch cursor/limit), watchlist docs,
 *           optional bbox/externalRegisters overrides, upstream CoCT responses
 *   Output: persisted `watchlist_monitor_state/{watchlistId}`, deduplicated
 *           `match_logs` documents, and structured WatchlistMonitorRunSummary
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Hardened monitoring with deterministic `match_logs` document IDs,
 *     per-register stale hash pruning and state bounds, non-merge state writes,
 *     FieldPath.documentId() cursor pagination, concurrent register queries, and
 *     bounded-concurrency wall-clock-budgeted batch execution.
 *   - 2026-12-29: Initial implementation for Express bbox watchlist monitoring.
 *   - 2026-12-30: Added bulk Firestore prefetching (db.getAll), bounded concurrency
 *     waves with parallel register polling, and chunked WriteBatch commits.
 *
 * AI AGENT NOTES:
 *   - Never trust client-supplied ownerUid or tenantId; always resolve owner
 *     tenant membership from `/users/{ownerUid}`.
 *   - Keep upstream timeouts bounded at 8,000 ms so Express workers never stall.
 * ============================================================
 */

import { createHash } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';
import { validateWgs84Bbox, type Wgs84Bbox } from '../../utils/coordinateGuards.ts';
import {
  queryBuildingPlanApprovalsInBbox,
  type BuildingPlanBboxRecord,
} from '../../services/planning/developmentPrecedentService.ts';
import {
  COCT_FEATURE_ENDPOINTS,
  queryFeatureServer,
} from '../../agent-core/tools/arcGisQuery.ts';

export type WatchlistRegisterName = 'building_plans' | 'zoning';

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
export const FIRESTORE_BATCH_WRITE_LIMIT = 500;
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

export interface WatchlistCommitPayload {
  entries: MonitorMatchLogEntry[];
  state: WatchlistMonitorStateDoc;
}

export interface WatchlistMonitorStore {
  getWatchlistById: (watchlistId: string) => Promise<StoredWatchlist | null>;
  getWatchlistsByOwner: (ownerUid: string) => Promise<StoredWatchlist[]>;
  listAlertEnabledWatchlistsBatch: (
    limit: number,
    cursor?: string,
  ) => Promise<{ watchlists: StoredWatchlist[]; nextCursor: string | null }>;
  getUserTenantId: (ownerUid: string) => Promise<string | null>;
  getMonitorState: (watchlistId: string) => Promise<WatchlistMonitorStateDoc | null>;
  saveMonitorState: (state: WatchlistMonitorStateDoc) => Promise<void>;
  commitMatchLogs: (entries: MonitorMatchLogEntry[]) => Promise<void>;
  getUserTenantIds?: (ownerUids: string[]) => Promise<Map<string, string | null>>;
  getMonitorStates?: (
    watchlistIds: string[],
  ) => Promise<Map<string, WatchlistMonitorStateDoc | null>>;
  commitWatchlistResults?: (payloads: WatchlistCommitPayload[]) => Promise<void>;
}

export interface WatchlistMonitorDeps {
  store: WatchlistMonitorStore;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  concurrency?: number;
  batchConcurrency?: number;
  batchBudgetMs?: number;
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
  results: WatchlistCheckResult[];
  errors: Array<{ watchlistId: string; error: string }>;
}

export function normalizeMatchLogRegisterKey(sourceRegister: string | undefined): string {
  const normalized = (sourceRegister ?? '').trim().toLowerCase();
  if (normalized === 'coct_property_zoning' || normalized === 'zoning') {
    return 'zoning';
  }
  return normalized || 'unknown';
}

function normalizeFingerprintValue(value: unknown): string | number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed.toUpperCase() : null;
  }
  return null;
}

export function computeCanonicalChangeFingerprint(payload: Record<string, unknown>): string {
  const sortedEntries = Object.keys(payload)
    .sort()
    .map((key) => [key, payload[key] ?? null]);
  return createHash('sha256').update(JSON.stringify(sortedEntries)).digest('hex').slice(0, 24);
}

export function buildDeterministicMatchLogId(input: {
  watchlistId: string;
  sourceRegister?: string;
  erfNumber: string;
  changeFingerprint: string;
}): string {
  const watchlistId = input.watchlistId.trim();
  const registerKey = normalizeMatchLogRegisterKey(input.sourceRegister);
  const erfNumber = input.erfNumber.trim().toUpperCase();
  const fingerprint = input.changeFingerprint.trim().toLowerCase().slice(0, 24);
  const digest = createHash('sha256')
    .update(JSON.stringify([watchlistId, registerKey, erfNumber, fingerprint]))
    .digest('hex')
    .slice(0, 32);
  return `ml_${digest}`;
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

function clampUpstreamTimeoutMs(timeoutMs?: number): number {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs)) {
    return WATCHLIST_MONITOR_UPSTREAM_TIMEOUT_MS;
  }
  return Math.max(
    WATCHLIST_MONITOR_MIN_UPSTREAM_TIMEOUT_MS,
    Math.min(WATCHLIST_MONITOR_MAX_UPSTREAM_TIMEOUT_MS, timeoutMs),
  );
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
    const hash = computeCanonicalChangeFingerprint({
      caseId: normalizeFingerprintValue(record.caseId),
      erfNumber: normalizeFingerprintValue(record.erfNumber),
      suburb: normalizeFingerprintValue(record.suburb),
      workDescription: normalizeFingerprintValue(record.workDescription),
      submissionDate: normalizeFingerprintValue(record.submissionDate),
      approvalDate: normalizeFingerprintValue(record.approvalDate),
      commencementDate: normalizeFingerprintValue(record.commencementDate),
      completionDate: normalizeFingerprintValue(record.completionDate),
    });
    nextHashes[key] = hash;

    const prevHash = previousHashes[key];
    if (prevHash !== hash) {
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
      const hash = computeCanonicalChangeFingerprint({
        erfNumber: normalizeFingerprintValue(erfNumber),
        suburb: normalizeFingerprintValue(suburb),
        zoning: normalizeFingerprintValue(zoneCode || zoneDesc),
      });
      nextHashes[key] = hash;

      const prevHash = previousHashes[key];
      if (prevHash !== hash) {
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

interface PrefetchedWatchlistContext {
  tenantIds: Map<string, string | null>;
  monitorStates: Map<string, WatchlistMonitorStateDoc | null>;
  tenantErrors: Map<string, Error>;
  stateErrors: Map<string, Error>;
}

interface PreparedWatchlistEvaluation {
  result: WatchlistCheckResult;
  commitPayload: WatchlistCommitPayload | null;
}

function normalizeConcurrency(raw: number | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 1) {
    return Math.floor(raw);
  }
  return WATCHLIST_MONITOR_DEFAULT_CONCURRENCY;
}

async function prefetchWatchlistContext(
  store: WatchlistMonitorStore,
  ownerUids: string[],
  watchlistIds: string[],
): Promise<PrefetchedWatchlistContext> {
  const uniqueOwnerUids = Array.from(new Set(ownerUids.filter((u) => u.trim().length > 0)));
  const uniqueWatchlistIds = Array.from(new Set(watchlistIds.filter((id) => id.trim().length > 0)));

  const tenantIds = new Map<string, string | null>();
  const monitorStates = new Map<string, WatchlistMonitorStateDoc | null>();
  const tenantErrors = new Map<string, Error>();
  const stateErrors = new Map<string, Error>();

  if (uniqueOwnerUids.length === 0 && uniqueWatchlistIds.length === 0) {
    return { tenantIds, monitorStates, tenantErrors, stateErrors };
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

  const loadStates = async (): Promise<void> => {
    if (uniqueWatchlistIds.length === 0) return;
    if (store.getMonitorStates) {
      const bulkStates = await store.getMonitorStates(uniqueWatchlistIds);
      for (const id of uniqueWatchlistIds) {
        monitorStates.set(id, bulkStates.get(id) ?? null);
      }
      return;
    }
    const settled = await Promise.allSettled(
      uniqueWatchlistIds.map(async (id) => ({
        id,
        state: await store.getMonitorState(id),
      })),
    );
    for (let i = 0; i < settled.length; i += 1) {
      const outcome = settled[i];
      const id = uniqueWatchlistIds[i];
      if (outcome.status === 'fulfilled') {
        monitorStates.set(id, outcome.value.state ?? null);
      } else {
        stateErrors.set(
          id,
          outcome.reason instanceof Error
            ? outcome.reason
            : new Error('Failed to load monitor state.'),
        );
      }
    }
  };

  await Promise.all([loadTenants(), loadStates()]);

  return { tenantIds, monitorStates, tenantErrors, stateErrors };
}

async function prepareWatchlistEvaluation(
  watchlist: StoredWatchlist,
  bboxOverride: unknown,
  registersOverride: unknown,
  prefetched: PrefetchedWatchlistContext,
  deps: WatchlistMonitorDeps,
): Promise<PreparedWatchlistEvaluation> {
  const now = deps.now ?? (() => new Date());
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = clampUpstreamTimeoutMs(deps.timeoutMs);

  const rawBbox = bboxOverride !== undefined ? bboxOverride : watchlist.filters?.bbox;
  if (rawBbox === undefined || rawBbox === null) {
    return {
      result: {
        watchlistId: watchlist.id,
        ownerUid: watchlist.ownerUid,
        skipped: true,
        skipReason: 'no_bbox',
        registersChecked: [],
        createdMatchLogs: 0,
        upstreamErrors: [],
      },
      commitPayload: null,
    };
  }

  const bboxValidation = validateWgs84Bbox(rawBbox);
  if (!bboxValidation.valid) {
    throw new WatchlistMonitorValidationError(bboxValidation.reason);
  }
  const bbox = bboxValidation.bbox;

  const tenantErr = prefetched.tenantErrors.get(watchlist.ownerUid);
  if (tenantErr) {
    throw tenantErr;
  }
  const stateErr = prefetched.stateErrors.get(watchlist.id);
  if (stateErr) {
    throw stateErr;
  }

  const registers = parseExternalRegisters(
    registersOverride !== undefined ? registersOverride : watchlist.filters?.externalRegisters,
  );

  // Verify owner tenant membership via /users/{ownerUid} before writing match_logs
  const verifiedOwnerTenantId = prefetched.tenantIds.has(watchlist.ownerUid)
    ? (prefetched.tenantIds.get(watchlist.ownerUid) ?? null)
    : await deps.store.getUserTenantId(watchlist.ownerUid);

  const prevState = prefetched.monitorStates.has(watchlist.id)
    ? (prefetched.monitorStates.get(watchlist.id) ?? null)
    : await deps.store.getMonitorState(watchlist.id);

  const previousHashes: Record<string, string> = { ...(prevState?.recordHashes ?? {}) };
  const nextHashes: Record<string, string> = { ...previousHashes };
  const allChanges: DetectedRegisterChange[] = [];
  const upstreamErrors: string[] = [];

  const checkBuildingPlans = registers.includes('building_plans');
  const checkZoning = registers.includes('zoning');
  const detectDeps = { fetchImpl, now, timeoutMs };

  const [bpRes, zRes] = await Promise.all([
    checkBuildingPlans
      ? detectBuildingPlanChanges(bbox, watchlist.filters ?? {}, previousHashes, detectDeps)
      : Promise.resolve(null),
    checkZoning
      ? detectZoningChanges(bbox, watchlist.filters ?? {}, previousHashes, detectDeps)
      : Promise.resolve(null),
  ]);

  // Apply building_plans before zoning to preserve deterministic ordering
  if (bpRes) {
    if (bpRes.upstreamError) {
      upstreamErrors.push(bpRes.upstreamError);
    } else {
      for (const existingKey of Object.keys(nextHashes)) {
        if (existingKey.startsWith('building_plans:')) {
          delete nextHashes[existingKey];
        }
      }
      Object.assign(nextHashes, bpRes.nextHashes);
      allChanges.push(...bpRes.changes);
    }
  }

  if (zRes) {
    if (zRes.upstreamError) {
      upstreamErrors.push(zRes.upstreamError);
    } else {
      for (const existingKey of Object.keys(nextHashes)) {
        if (existingKey.startsWith('zoning:')) {
          delete nextHashes[existingKey];
        }
      }
      Object.assign(nextHashes, zRes.nextHashes);
      allChanges.push(...zRes.changes);
    }
  }

  const boundedHashes = boundMonitorStateHashes(nextHashes);

  const matchedAt = now().toISOString();
  const entries: MonitorMatchLogEntry[] = allChanges.map((change) => {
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

  return {
    result: {
      watchlistId: watchlist.id,
      ownerUid: watchlist.ownerUid,
      skipped: false,
      registersChecked: registers,
      createdMatchLogs: entries.length,
      upstreamErrors,
    },
    commitPayload: {
      entries,
      state: {
        watchlistId: watchlist.id,
        ownerUid: watchlist.ownerUid,
        lastCheckedAt: matchedAt,
        recordHashes: boundedHashes,
      },
    },
  };
}

function collectPrefetchTargets(
  watchlists: StoredWatchlist[],
  bboxOverride: unknown,
): { ownerUids: string[]; watchlistIds: string[] } {
  const ownerUids: string[] = [];
  const watchlistIds: string[] = [];
  for (const wl of watchlists) {
    const rawBbox = bboxOverride !== undefined ? bboxOverride : wl.filters?.bbox;
    if (rawBbox === undefined || rawBbox === null) {
      continue;
    }
    if (!validateWgs84Bbox(rawBbox).valid) {
      continue;
    }
    ownerUids.push(wl.ownerUid);
    watchlistIds.push(wl.id);
  }
  return { ownerUids, watchlistIds };
}

async function executeWatchlistWaves(options: {
  watchlists: StoredWatchlist[];
  bboxOverride?: unknown;
  registersOverride?: unknown;
  prefetched: PrefetchedWatchlistContext;
  deps: WatchlistMonitorDeps;
  isolateErrors: boolean;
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
    bboxOverride,
    registersOverride,
    prefetched,
    deps,
    isolateErrors,
    budgetMs,
    startedAtMs,
  } = options;
  const now = deps.now ?? (() => new Date());
  const waveStartMs = startedAtMs ?? now().getTime();
  const concurrency = normalizeConcurrency(options.concurrency ?? deps.concurrency);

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
      | { ok: true; prepared: PreparedWatchlistEvaluation }
      | { ok: false; watchlistId: string; error: string };

    const outcomes: WaveOutcome[] = await Promise.all(
      wave.map(async (wl): Promise<WaveOutcome> => {
        if (!isolateErrors) {
          const prepared = await prepareWatchlistEvaluation(
            wl,
            bboxOverride,
            registersOverride,
            prefetched,
            deps,
          );
          return { ok: true, prepared };
        }
        try {
          const prepared = await prepareWatchlistEvaluation(
            wl,
            bboxOverride,
            registersOverride,
            prefetched,
            deps,
          );
          return { ok: true, prepared };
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
      if (outcome.ok && outcome.prepared.commitPayload) {
        pendingCommits.push({
          outcomeIndex: i,
          watchlistId: outcome.prepared.result.watchlistId,
          payload: outcome.prepared.commitPayload,
        });
      }
    }

    const commitErrorsByOutcomeIndex = new Map<number, string>();

    if (pendingCommits.length > 0) {
      if (deps.store.commitWatchlistResults) {
        if (!isolateErrors) {
          await deps.store.commitWatchlistResults(pendingCommits.map((c) => c.payload));
        } else {
          try {
            await deps.store.commitWatchlistResults(pendingCommits.map((c) => c.payload));
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to commit watchlist results.';
            for (const c of pendingCommits) {
              commitErrorsByOutcomeIndex.set(c.outcomeIndex, message);
            }
          }
        }
      } else {
        for (const c of pendingCommits) {
          const runFallbackCommit = async () => {
            if (c.payload.entries.length > 0) {
              await deps.store.commitMatchLogs(c.payload.entries);
            }
            await deps.store.saveMonitorState(c.payload.state);
          };

          if (!isolateErrors) {
            await runFallbackCommit();
          } else {
            try {
              await runFallbackCommit();
            } catch (err) {
              commitErrorsByOutcomeIndex.set(
                c.outcomeIndex,
                err instanceof Error ? err.message : 'Failed to commit watchlist results.',
              );
            }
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
        errors.push({ watchlistId: outcome.prepared.result.watchlistId, error: commitErr });
        continue;
      }
      results.push(outcome.prepared.result);
      createdMatchLogs += outcome.prepared.result.createdMatchLogs;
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

  const eligibleWatchlists = targetWatchlists.filter((wl) => wl.ownerUid === ownerUid);

  // Validate watchlist-level bboxes up front so invalid configs fail fast before prefetching
  if (request.bbox === undefined || request.bbox === null) {
    for (const wl of eligibleWatchlists) {
      const rawBbox = wl.filters?.bbox;
      if (rawBbox !== undefined && rawBbox !== null) {
        const validation = validateWgs84Bbox(rawBbox);
        if (!validation.valid) {
          throw new WatchlistMonitorValidationError(validation.reason);
        }
      }
    }
  }

  const { ownerUids, watchlistIds } = collectPrefetchTargets(eligibleWatchlists, request.bbox);
  const prefetched = await prefetchWatchlistContext(deps.store, ownerUids, watchlistIds);

  const { results, createdMatchLogs } = await executeWatchlistWaves({
    watchlists: eligibleWatchlists,
    bboxOverride: request.bbox,
    registersOverride: request.externalRegisters,
    prefetched,
    deps,
    isolateErrors: false,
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

  const rawLimit = typeof request.limit === 'number' && Number.isFinite(request.limit)
    ? Math.floor(request.limit)
    : WATCHLIST_MONITOR_DEFAULT_BATCH_LIMIT;
  const limit = Math.min(Math.max(1, rawLimit), WATCHLIST_MONITOR_MAX_BATCH_LIMIT);

  const { watchlists, nextCursor: storeNextCursor } = await deps.store.listAlertEnabledWatchlistsBatch(
    limit,
    request.cursor,
  );

  const { ownerUids, watchlistIds } = collectPrefetchTargets(watchlists, undefined);
  const prefetched = await prefetchWatchlistContext(deps.store, ownerUids, watchlistIds);

  const { results, errors, createdMatchLogs, completedCount } = await executeWatchlistWaves({
    watchlists,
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
    filters: (raw.filters && typeof raw.filters === 'object'
      ? raw.filters
      : {}) as StoredWatchlistFilters,
  };
}

function parseMonitorStateDoc(
  watchlistId: string,
  data: Record<string, unknown> | undefined,
): WatchlistMonitorStateDoc {
  return {
    watchlistId,
    ownerUid: typeof data?.ownerUid === 'string' ? data.ownerUid : '',
    lastCheckedAt: typeof data?.lastCheckedAt === 'string' ? data.lastCheckedAt : '',
    recordHashes:
      data?.recordHashes && typeof data.recordHashes === 'object'
        ? (data.recordHashes as Record<string, string>)
        : {},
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

    getUserTenantIds: async (ownerUids: string[]) => {
      const result = new Map<string, string | null>();
      const uncachedUids: string[] = [];

      for (const rawUid of ownerUids) {
        const uid = rawUid.trim();
        if (!uid) continue;
        if (result.has(uid)) continue;
        if (tenantCache.has(uid)) {
          result.set(uid, tenantCache.get(uid) ?? null);
        } else {
          result.set(uid, null);
          uncachedUids.push(uid);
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
            tenantCache.set(uid, null);
            result.set(uid, null);
            continue;
          }
          const rawTenant = snap.data()?.tenantId;
          const tenantId =
            typeof rawTenant === 'string' && rawTenant.trim() ? rawTenant.trim() : null;
          tenantCache.set(uid, tenantId);
          result.set(uid, tenantId);
        }
      }

      return result;
    },

    getMonitorState: async (watchlistId: string) => {
      const snap = await db.collection('watchlist_monitor_state').doc(watchlistId).get();
      if (!snap.exists) return null;
      return parseMonitorStateDoc(watchlistId, snap.data() as Record<string, unknown> | undefined);
    },

    getMonitorStates: async (watchlistIds: string[]) => {
      const result = new Map<string, WatchlistMonitorStateDoc | null>();
      const uniqueIds = Array.from(
        new Set(watchlistIds.map((id) => id.trim()).filter((id) => id.length > 0)),
      );

      for (let i = 0; i < uniqueIds.length; i += FIRESTORE_GET_ALL_CHUNK_SIZE) {
        const chunk = uniqueIds.slice(i, i + FIRESTORE_GET_ALL_CHUNK_SIZE);
        const refs = chunk.map((id) => db.collection('watchlist_monitor_state').doc(id));
        const snaps = await db.getAll(...refs);
        for (let j = 0; j < chunk.length; j += 1) {
          const id = chunk[j];
          const snap = snaps[j];
          if (!snap?.exists) {
            result.set(id, null);
          } else {
            result.set(
              id,
              parseMonitorStateDoc(id, snap.data() as Record<string, unknown> | undefined),
            );
          }
        }
      }

      return result;
    },

    saveMonitorState: async (state: WatchlistMonitorStateDoc) => {
      await db.collection('watchlist_monitor_state').doc(state.watchlistId).set(state);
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
        const totalOpsForWatchlist = payload.entries.length + 1;
        const stateRef = db.collection('watchlist_monitor_state').doc(payload.state.watchlistId);

        if (totalOpsForWatchlist <= FIRESTORE_BATCH_WRITE_LIMIT) {
          // Keep match_logs and monitor state atomic in the same WriteBatch
          if (currentOpCount > 0 && currentOpCount + totalOpsForWatchlist > FIRESTORE_BATCH_WRITE_LIMIT) {
            await flushCurrentBatch();
          }
          for (const entry of payload.entries) {
            batch.set(matchLogRef(entry), entry);
          }
          batch.set(stateRef, payload.state);
          currentOpCount += totalOpsForWatchlist;
        } else {
          // Single watchlist exceeds 500 writes: commit log chunks strictly before state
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

          // Remaining entries (< 500) + state (1) <= 500, so they fit in one batch
          for (let i = entryOffset; i < payload.entries.length; i += 1) {
            batch.set(matchLogRef(payload.entries[i]), payload.entries[i]);
            currentOpCount += 1;
          }
          batch.set(stateRef, payload.state);
          currentOpCount += 1;
        }
      }

      await flushCurrentBatch();
    },
  };
}
