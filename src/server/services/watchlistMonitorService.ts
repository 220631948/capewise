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
 *   - 2026-12-30: Added bounded watchlist concurrency, parallel register polling,
 *     and in-flight tenant cache coalescing.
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
  getMonitorState: (watchlistId: string) => Promise<WatchlistMonitorStateDoc | null>;
  saveMonitorState: (state: WatchlistMonitorStateDoc) => Promise<void>;
  commitMatchLogs: (entries: MonitorMatchLogEntry[]) => Promise<void>;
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

function resolveConcurrency(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return WATCHLIST_MONITOR_DEFAULT_CONCURRENCY;
  }
  return Math.max(1, Math.floor(raw));
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(items[currentIndex]);
    }
  }

  const workerCount = Math.min(Math.max(1, Math.floor(concurrency)), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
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

async function evaluateWatchlist(
  watchlist: StoredWatchlist,
  bboxOverride: unknown,
  registersOverride: unknown,
  deps: WatchlistMonitorDeps,
): Promise<WatchlistCheckResult> {
  const now = deps.now ?? (() => new Date());
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = clampUpstreamTimeoutMs(deps.timeoutMs);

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

  // Verify owner tenant membership via /users/{ownerUid} and load prior state in parallel
  const [verifiedOwnerTenantId, prevState] = await Promise.all([
    deps.store.getUserTenantId(watchlist.ownerUid),
    deps.store.getMonitorState(watchlist.id),
  ]);
  const previousHashes: Record<string, string> = { ...(prevState?.recordHashes ?? {}) };
  const nextHashes: Record<string, string> = { ...previousHashes };
  const allChanges: DetectedRegisterChange[] = [];
  const upstreamErrors: string[] = [];

  const registerDeps = { fetchImpl, now, timeoutMs };
  const filters = watchlist.filters ?? {};
  const checkBuildingPlans = registers.includes('building_plans');
  const checkZoning = registers.includes('zoning');

  const [bpRes, zRes] = await Promise.all([
    checkBuildingPlans
      ? detectBuildingPlanChanges(bbox, filters, previousHashes, registerDeps)
      : Promise.resolve(null),
    checkZoning
      ? detectZoningChanges(bbox, filters, previousHashes, registerDeps)
      : Promise.resolve(null),
  ]);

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

  if (entries.length > 0) {
    await deps.store.commitMatchLogs(entries);
  }

  await deps.store.saveMonitorState({
    watchlistId: watchlist.id,
    ownerUid: watchlist.ownerUid,
    lastCheckedAt: matchedAt,
    recordHashes: boundedHashes,
  });

  return {
    watchlistId: watchlist.id,
    ownerUid: watchlist.ownerUid,
    skipped: false,
    registersChecked: registers,
    createdMatchLogs: entries.length,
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

  const ownedWatchlists = targetWatchlists.filter((wl) => wl.ownerUid === ownerUid);
  const concurrency = resolveConcurrency(deps.concurrency);
  const results = await mapWithConcurrency(ownedWatchlists, concurrency, (wl) =>
    evaluateWatchlist(wl, request.bbox, request.externalRegisters, deps),
  );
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

  const rawLimit = typeof request.limit === 'number' && Number.isFinite(request.limit)
    ? Math.floor(request.limit)
    : WATCHLIST_MONITOR_DEFAULT_BATCH_LIMIT;
  const limit = Math.min(Math.max(1, rawLimit), WATCHLIST_MONITOR_MAX_BATCH_LIMIT);

  const { watchlists, nextCursor: storeNextCursor } = await deps.store.listAlertEnabledWatchlistsBatch(
    limit,
    request.cursor,
  );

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
          const result = await evaluateWatchlist(wl, undefined, undefined, deps);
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

    getMonitorState: async (watchlistId: string) => {
      const snap = await db.collection('watchlist_monitor_state').doc(watchlistId).get();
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

    saveMonitorState: async (state: WatchlistMonitorStateDoc) => {
      await db.collection('watchlist_monitor_state').doc(state.watchlistId).set(state);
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
