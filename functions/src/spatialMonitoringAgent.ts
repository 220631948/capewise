/**
 * ============================================================
 * FILE: functions/src/spatialMonitoringAgent.ts
 * PURPOSE:
 *   Scheduled Firebase v2 Cloud Functions pipeline that turns saved
 *   CapeWise watchlists with spatial Areas of Interest (AOIs) into
 *   horizontally scalable autonomous monitoring agents across City of
 *   Cape Town registers and tenant-scoped Firestore `erfs` valuation records.
 *
 * RESPONSIBILITIES:
 *   - Maintain server-managed schedule records in `watchlist_monitor_state/{watchlistId}`
 *     via `syncWatchlistMonitorState` (`onDocumentWritten('watchlists/{watchlistId}')`)
 *   - Query only due active watchlists (`active == true && nextDueAt <= now`) in
 *     paginated batches inside `scheduledSpatialMonitoringAgent` and fan out
 *     per-watchlist tasks to `processSpatialMonitoringWatchlist` (`onTaskDispatched`)
 *   - Run each watchlist's due registers in parallel inside an isolated Cloud Tasks
 *     worker with bounded rate limits, retries, and per-task timeout
 *   - Validate all AOI coordinates in EPSG:4326 and reject Null Island [0, 0]
 *     before making any upstream FeatureServer request
 *   - Enforce strict outbound host allowlist (`services6.arcgis.com` and
 *     `esapqa.capetown.gov.za`), feature page cap (`resultRecordCount <= 200`),
 *     and per-request timeouts (8–12s)
 *   - Poll CoCT Building Plan Approvals, live HPOZ gazettes, CoCT Property &
 *     Zoning FeatureServers, and tenant-scoped Firestore `erfs` valuations
 *     using `(tenantId, spatialBuckets)` with a single cached tenant fallback
 *   - Persist per-watchlist register baselines in
 *     `watchlist_monitor_snapshots/{snapshotId}` and preserve prior baselines
 *     on upstream failures without emitting false alerts
 *   - Compute deterministic diffs (`changeSummary`, SHA-256 `changeHash`) and
 *     write idempotent `match_logs` keyed by `(watchlistId, changeHash)`
 *     without full `match_logs` collection scans
 *   - Advance `nextDueAt` in `watchlist_monitor_state/{watchlistId}` after
 *     successful register runs while preserving retry eligibility on failures
 *   - Enforce multi-tenant isolation by verifying `/users/{ownerUid}.tenantId`
 *     before matching tenant-scoped `erfs` (never `.where('tenantId')` on watchlists)
 *
 * ARCHITECTURE ROLE:
 *   Cloud Functions triggers (`scheduledSpatialMonitoringAgent`,
 *   `processSpatialMonitoringWatchlist`, `syncWatchlistMonitorState`)
 *   re-exported from `functions/src/index.ts`.
 *   Self-contained inside `functions/src/` with zero cross-root imports.
 *
 * KEY ELEMENTS:
 *   - scheduledSpatialMonitoringAgent — Firebase v2 `onSchedule` paginated dispatcher
 *   - processSpatialMonitoringWatchlist — Firebase v2 `onTaskDispatched` worker
 *   - syncWatchlistMonitorState — Firebase v2 `onDocumentWritten` state synchronizer
 *   - dispatchDueWatchlists, runWatchlistMonitoringWorker, handleWatchlistWritten
 *   - runScheduledSpatialMonitoring — testable batch orchestrator with DI
 *   - buildMatchLogDocId, computeNextDueAt, buildWatchlistMonitorState
 *   - assertAllowedOutboundHost, isWatchlistDue, computeRegisterDiff
 *   - pollBuildingPlans, pollHpozRegister, pollCoctPropertyAndZoning, pollErfValuations
 *
 * DEPENDENCIES:
 *   - node:crypto (SHA-256 deterministic change & match_log ID hashing)
 *   - firebase-functions/v2/scheduler (onSchedule)
 *   - firebase-functions/v2/tasks (onTaskDispatched)
 *   - firebase-functions/v2/firestore (onDocumentWritten)
 *   - firebase-admin/firestore (Firestore type)
 *   - ./admin (getAdminDb, getAdminFunctions)
 *   - ./spatialMonitoringGeometry
 *
 * DATA FLOW:
 *   Input:
 *     `watchlists/{watchlistId}` writes -> `watchlist_monitor_state/{watchlistId}`
 *     Cloud Scheduler (`every 6 hours`) -> paginated `watchlist_monitor_state` query ->
 *     Cloud Tasks queue (`processSpatialMonitoringWatchlist`) -> isolated worker reads
 *     single watchlist, `/users/{ownerUid}`, `watchlist_monitor_snapshots`, bucketed `erfs`,
 *     and verified CoCT FeatureServers
 *   Output:
 *     Updated `watchlist_monitor_snapshots/{snapshotId}` baselines, advanced
 *     `watchlist_monitor_state/{watchlistId}.nextDueAt`, and idempotent deterministic
 *     unread `match_logs` documents with `sourceRegister`, `changeSummary`,
 *     `changeHash`, and `retrievedAt`
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Replaced full `watchlists`/`match_logs`/`erfs` scans with
 *     `watchlist_monitor_state` scheduling, Cloud Tasks fan-out, parallel register
 *     polling, deterministic keyed `match_logs`, and `(tenantId, spatialBuckets)`
 *     `erfs` queries with cached legacy fallback.
 *   - 2026-12-30: Hardened monitoring with deterministic `match_logs` document IDs,
 *     commit-before-snapshot ordering, isolated catch-block snapshot error writes,
 *     and compacted/size-bounded `watchlist_monitor_snapshots` documents.
 *   - 2026-12-30: Deferred match_logs hash reads until diffs exist, added run-scoped
 *     promise caches for user/tenant erfs, projected Firestore queries with .select(),
 *     and parallelized per-watchlist register polling via Promise.all.
 *   - 2026-12-29: Initial implementation of scheduled spatial monitoring agents.
 *
 * AI AGENT NOTES:
 *   - Never query `.where('tenantId', ...)` on `watchlists`; watchlists are `ownerUid`-scoped.
 *   - Never include VALUATION/MARKET_VALUATION in CoCT Property FeatureServer outFields.
 *   - Always preserve prior `records` in `watchlist_monitor_snapshots` when an upstream fails.
 * ============================================================
 */

import { createHash } from 'node:crypto';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { getAdminDb, getAdminFunctions } from './admin';
import {
  aoiToEsriPolygonGeometry,
  aoiToSpatialBuckets,
  extractValidLngLat,
  geometryIntersectsAoi,
  pointIntersectsAoi,
  validateSpatialAoi,
  type MonitoredRegister,
  type MonitoringCadence,
  type SpatialAoi,
} from './spatialMonitoringGeometry';

export const ALLOWED_MONITORING_HOSTS = new Set<string>([
  'services6.arcgis.com',
  'esapqa.capetown.gov.za',
]);

export const COCT_MONITORING_ENDPOINTS = {
  buildingPlans:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0/query',
  hpoz:
    'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3/query',
  property:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query',
  zoning:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0/query',
} as const;

export const CCT_PARCEL_OUT_FIELDS = [
  'SL_LAND_PRCL_KEY',
  'SG26_CODE',
  'PRTY_NMBR',
  'ZONING',
  'STR_NAME',
  'ADR_NO',
  'ADR_NO_SFX',
  'OFC_SBRB_NAME',
  'WARD_NAME',
  'LU_LGL_STS_DSCR',
] as const;

export const WATCHLIST_MONITORING_SELECT_FIELDS = [
  'ownerUid',
  'alertsEnabled',
  'monitoringCadence',
  'spatialAoi',
  'monitoredRegisters',
  'filters',
] as const;

export const ERF_VALUATION_SELECT_FIELDS = [
  'tenantId',
  'erfNumber',
  'allotmentArea',
  'askingPrice',
  'lastValuation',
  'landValue',
  'geometry',
  'location',
  'centroid',
  'coordinates',
  'lng',
  'lat',
  'longitude',
  'latitude',
] as const;

export const MAX_RESULT_RECORD_COUNT = 200;
export const MAX_SNAPSHOT_RECORDS = 250;
export const MAX_SNAPSHOT_BYTES = 512 * 1024;
const MAX_SNAPSHOT_FIELD_LENGTH = 200;
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 10_000;
export const MIN_UPSTREAM_TIMEOUT_MS = 8_000;
export const MAX_UPSTREAM_TIMEOUT_MS = 12_000;
export const MAX_CONCURRENT_WATCHLISTS = 5;
export const SPATIAL_MONITORING_TASK_QUEUE = 'processSpatialMonitoringWatchlist';
export const DEFAULT_DISPATCH_PAGE_SIZE = 100;
export const MAX_DISPATCH_PAGES = 1_000;
export const TASK_DISPATCH_CONCURRENCY = 10;
export const FIRESTORE_ARRAY_CONTAINS_ANY_LIMIT = 30;
export const MAX_SPATIAL_BUCKET_QUERY_KEYS = 90;
const FIRESTORE_BATCH_WRITE_LIMIT = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

export interface NormalizedRegisterRecord {
  recordKey: string;
  erfNumber: string;
  allotmentArea: string;
  fields: Record<string, string | number | null>;
}

export interface RegisterDiffItem {
  recordKey: string;
  erfNumber: string;
  allotmentArea: string;
  sourceRegister: MonitoredRegister;
  changeSummary: string;
  changeHash: string;
  retrievedAt: string;
}

export interface MonitorSnapshotDoc {
  watchlistId: string;
  ownerUid: string;
  tenantId?: string;
  register: MonitoredRegister;
  records: Record<string, NormalizedRegisterRecord>;
  lastRunAt: string;
  lastSuccessAt?: string;
  lastError?: string | null;
  status: 'ok' | 'error';
}

export interface SpatialWatchlistDoc {
  id: string;
  data: () => Record<string, unknown> | undefined;
}

export interface SpatialUserDoc {
  exists: boolean;
  data: () => Record<string, unknown> | undefined;
}

export interface SpatialErfDoc {
  id: string;
  data: () => Record<string, unknown> | undefined;
}

export interface WatchlistMonitorStateDoc {
  watchlistId: string;
  ownerUid: string;
  active: boolean;
  cadence: MonitoringCadence | null;
  nextDueAt: string | null;
  lastDispatchedAt?: string | null;
  lastRunAt?: string | null;
  lastSuccessAt?: string | null;
  updatedAt: string;
}

export interface WatchlistMonitorStatePage {
  docs: Array<{ id: string; data: WatchlistMonitorStateDoc }>;
  nextCursor: unknown | null;
}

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

export interface SpatialMonitoringDbAdapter {
  getWatchlists: () => Promise<SpatialWatchlistDoc[]>;
  getWatchlistDoc?: (watchlistId: string) => Promise<SpatialWatchlistDoc | null>;
  getMonitorState?: (watchlistId: string) => Promise<WatchlistMonitorStateDoc | null>;
  saveMonitorState?: (watchlistId: string, state: WatchlistMonitorStateDoc) => Promise<void>;
  deleteMonitorState?: (watchlistId: string) => Promise<void>;
  getDueMonitorStatesPage?: (
    nowIso: string,
    pageSize: number,
    cursor?: unknown
  ) => Promise<WatchlistMonitorStatePage>;
  getUserDoc: (uid: string) => Promise<SpatialUserDoc>;
  getSnapshot: (snapshotId: string) => Promise<MonitorSnapshotDoc | null>;
  saveSnapshot: (snapshotId: string, snapshot: MonitorSnapshotDoc) => Promise<void>;
  getErfsForTenant: (tenantId: string | null) => Promise<SpatialErfDoc[]>;
  getErfsForTenantBySpatialBuckets?: (
    tenantId: string | null,
    spatialBuckets: string[]
  ) => Promise<SpatialErfDoc[]>;
  tenantHasSpatialBucketedErfs?: (tenantId: string | null) => Promise<boolean>;
  getExistingChangeHashes: (watchlistId: string) => Promise<Set<string>>;
  hasMatchLogByHash?: (watchlistId: string, changeHash: string) => Promise<boolean>;
  createMatchLogIfAbsent?: (docId: string, entry: Record<string, unknown>) => Promise<boolean>;
  commitMatchLogs: (entries: Array<Record<string, unknown>>) => Promise<void>;
}

export interface SpatialMonitoringDeps {
  dbAdapter?: SpatialMonitoringDbAdapter;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  maxResultRecordCount?: number;
  maxConcurrentWatchlists?: number;
  endpoints?: Partial<typeof COCT_MONITORING_ENDPOINTS>;
  pageSize?: number;
  maxPages?: number;
  enqueueWatchlistTask?: (payload: WatchlistTaskPayload) => Promise<void>;
}

export interface MonitoringRunSummary {
  evaluatedWatchlists: number;
  skippedWatchlists: number;
  invalidAoiWatchlists: number;
  alertsWritten: number;
  upstreamErrors: number;
}

export function assertAllowedOutboundHost(urlString: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new Error(`Invalid monitoring endpoint URL: ${urlString}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Monitoring endpoint must use HTTPS: ${urlString}`);
  }
  if (!ALLOWED_MONITORING_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Blocked outbound monitoring host: ${parsed.hostname}`);
  }
  return parsed;
}

export function clampTimeoutMs(timeoutMs?: number): number {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs)) {
    return DEFAULT_UPSTREAM_TIMEOUT_MS;
  }
  return Math.max(MIN_UPSTREAM_TIMEOUT_MS, Math.min(MAX_UPSTREAM_TIMEOUT_MS, timeoutMs));
}

export function clampRecordCount(limit?: number): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) {
    return MAX_RESULT_RECORD_COUNT;
  }
  return Math.min(Math.floor(limit), MAX_RESULT_RECORD_COUNT);
}

export function buildSnapshotId(watchlistId: string, register: MonitoredRegister): string {
  const safeWatchlistId = watchlistId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${safeWatchlistId}__${register}`;
}

export function buildMatchLogDocId(watchlistId: string, changeHash: string): string {
  const digest = createHash('sha256')
    .update(`${watchlistId}:${changeHash}`)
    .digest('hex')
    .slice(0, 32);
  return `sm_${digest}`;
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

export function isWatchlistDue(
  cadence: MonitoringCadence | undefined,
  lastSuccessAt: string | undefined,
  now: Date
): boolean {
  if (!cadence || cadence === 'paused') {
    return false;
  }
  if (!lastSuccessAt) {
    return true;
  }
  const lastMs = Date.parse(lastSuccessAt);
  if (Number.isNaN(lastMs)) {
    return true;
  }
  const elapsedMs = now.getTime() - lastMs;
  if (cadence === 'daily') {
    return elapsedMs >= DAY_MS;
  }
  if (cadence === 'weekly') {
    return elapsedMs >= WEEK_MS;
  }
  return false;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatIsoOrValue(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 100_000_000_000) {
    return new Date(value).toISOString().slice(0, 10);
  }
  return asNonEmptyString(value);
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

function compactFieldValue(value: string | number | null): string | number | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    return trimmed.length > MAX_SNAPSHOT_FIELD_LENGTH
      ? trimmed.slice(0, MAX_SNAPSHOT_FIELD_LENGTH)
      : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

export function compactAndBoundSnapshotRecords(
  records: Record<string, NormalizedRegisterRecord>,
  options: { maxRecords?: number; maxBytes?: number } = {}
): Record<string, NormalizedRegisterRecord> {
  const maxRecords = Math.max(1, options.maxRecords ?? MAX_SNAPSHOT_RECORDS);
  const maxBytes = Math.max(1024, options.maxBytes ?? MAX_SNAPSHOT_BYTES);
  const bounded: Record<string, NormalizedRegisterRecord> = {};
  const sortedKeys = Object.keys(records).sort();
  let runningBytes = 2; // '{}'
  let count = 0;

  for (const key of sortedKeys) {
    if (count >= maxRecords) {
      break;
    }
    const raw = records[key];
    if (!raw) continue;

    const compactedFields: Record<string, string | number | null> = {};
    for (const fieldKey of Object.keys(raw.fields).sort()) {
      const compactedVal = compactFieldValue(raw.fields[fieldKey]);
      if (compactedVal !== null) {
        compactedFields[fieldKey] = compactedVal;
      }
    }

    const compactedRecord: NormalizedRegisterRecord = {
      recordKey: raw.recordKey,
      erfNumber: raw.erfNumber.slice(0, MAX_SNAPSHOT_FIELD_LENGTH),
      allotmentArea: raw.allotmentArea.slice(0, MAX_SNAPSHOT_FIELD_LENGTH),
      fields: compactedFields,
    };

    const entryBytes =
      Buffer.byteLength(JSON.stringify(key), 'utf8') +
      1 +
      Buffer.byteLength(JSON.stringify(compactedRecord), 'utf8') +
      (count > 0 ? 1 : 0);

    if (runningBytes + entryBytes > maxBytes) {
      break;
    }

    bounded[key] = compactedRecord;
    runningBytes += entryBytes;
    count += 1;
  }

  return bounded;
}

function computeDeterministicHash(parts: unknown): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
}

function computeRegisterChangeHash(
  watchlistId: string,
  register: MonitoredRegister,
  recordKey: string,
  curr: NormalizedRegisterRecord,
  kind: 'added' | 'updated',
  changedPairs?: Array<[string, string | number | null, string | number | null]>
): string {
  if (register === 'building_plans') {
    const sharedPayload: Record<string, unknown> = {
      caseId: normalizeFingerprintValue(curr.fields.caseId),
      erfNumber: normalizeFingerprintValue(curr.erfNumber),
      suburb: normalizeFingerprintValue(curr.allotmentArea),
      workDescription: normalizeFingerprintValue(curr.fields.workDescription),
      submissionDate: normalizeFingerprintValue(curr.fields.submissionDate),
      approvalDate: normalizeFingerprintValue(curr.fields.approvalDate),
      commencementDate: normalizeFingerprintValue(curr.fields.commencementDate),
      completionDate: normalizeFingerprintValue(curr.fields.completionDate),
    };
    const sharedFieldNames = new Set([
      'caseId',
      'workDescription',
      'submissionDate',
      'approvalDate',
      'commencementDate',
      'completionDate',
    ]);
    if (
      kind === 'updated' &&
      changedPairs &&
      changedPairs.every(([field]) => !sharedFieldNames.has(field))
    ) {
      for (const [field, , newVal] of changedPairs) {
        sharedPayload[field] = normalizeFingerprintValue(newVal);
      }
    }
    return computeCanonicalChangeFingerprint(sharedPayload);
  }

  if (register === 'coct_property_zoning' && curr.fields.zoning !== undefined && curr.fields.zoning !== null) {
    const sharedPayload: Record<string, unknown> = {
      erfNumber: normalizeFingerprintValue(curr.erfNumber),
      suburb: normalizeFingerprintValue(curr.allotmentArea),
      zoning: normalizeFingerprintValue(curr.fields.zoning),
    };
    if (
      kind === 'updated' &&
      changedPairs &&
      changedPairs.every(([field]) => field !== 'zoning')
    ) {
      for (const [field, , newVal] of changedPairs) {
        sharedPayload[field] = normalizeFingerprintValue(newVal);
      }
    }
    return computeCanonicalChangeFingerprint(sharedPayload);
  }

  if (kind === 'added') {
    const sortedFieldKeys = Object.keys(curr.fields).sort();
    const canonicalPayload = sortedFieldKeys.map((field) => [field, curr.fields[field]]);
    return computeDeterministicHash({
      watchlistId,
      register,
      recordKey,
      kind: 'added',
      fields: canonicalPayload,
    });
  }

  return computeDeterministicHash({
    watchlistId,
    register,
    recordKey,
    kind: 'updated',
    changes: changedPairs ?? [],
  });
}

function formatFieldValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') {
    return 'none';
  }
  return String(value);
}

export function computeRegisterDiff(
  watchlistId: string,
  register: MonitoredRegister,
  previousRecords: Record<string, NormalizedRegisterRecord>,
  currentRecords: Record<string, NormalizedRegisterRecord>,
  retrievedAt: string
): RegisterDiffItem[] {
  const diffs: RegisterDiffItem[] = [];
  const sortedKeys = Object.keys(currentRecords).sort();

  for (const key of sortedKeys) {
    const curr = currentRecords[key];
    const prev = previousRecords[key];

    if (!prev) {
      const sortedFieldKeys = Object.keys(curr.fields).sort();
      const summaryParts = sortedFieldKeys
        .map((field) => {
          const val = curr.fields[field];
          return val !== null && val !== '' ? `${field}: ${val}` : null;
        })
        .filter((part): part is string => part !== null)
        .slice(0, 4);

      const changeSummary =
        summaryParts.length > 0
          ? `New record detected (${summaryParts.join(', ')})`
          : `New ${register} record detected for ERF ${curr.erfNumber}`;

      const changeHash = computeRegisterChangeHash(watchlistId, register, key, curr, 'added');

      diffs.push({
        recordKey: key,
        erfNumber: curr.erfNumber,
        allotmentArea: curr.allotmentArea,
        sourceRegister: register,
        changeSummary,
        changeHash,
        retrievedAt,
      });
      continue;
    }

    const allFieldKeys = Array.from(
      new Set([...Object.keys(prev.fields), ...Object.keys(curr.fields)])
    ).sort();
    const changedPairs: Array<[string, string | number | null, string | number | null]> = [];

    for (const field of allFieldKeys) {
      const oldVal = prev.fields[field] ?? null;
      const newVal = curr.fields[field] ?? null;
      if (!Object.is(oldVal, newVal)) {
        changedPairs.push([field, oldVal, newVal]);
      }
    }

    if (changedPairs.length === 0) {
      continue;
    }

    const changeSummary = changedPairs
      .map(
        ([field, oldVal, newVal]) =>
          `${field}: ${formatFieldValue(oldVal)} -> ${formatFieldValue(newVal)}`
      )
      .join('; ');

    const changeHash = computeRegisterChangeHash(
      watchlistId,
      register,
      key,
      curr,
      'updated',
      changedPairs
    );

    diffs.push({
      recordKey: key,
      erfNumber: curr.erfNumber,
      allotmentArea: curr.allotmentArea,
      sourceRegister: register,
      changeSummary,
      changeHash,
      retrievedAt,
    });
  }

  return diffs;
}

async function fetchCoctJson(
  endpointUrl: string,
  params: URLSearchParams,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<Record<string, unknown>> {
  assertAllowedOutboundHost(endpointUrl);
  const res = await fetchImpl(`${endpointUrl}?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/geo+json, application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`CoCT upstream HTTP ${res.status} for ${endpointUrl}`);
  }
  const payload = (await res.json()) as Record<string, unknown>;
  if (payload && typeof payload === 'object' && 'error' in payload && payload.error) {
    const errObj = payload.error as { message?: string };
    throw new Error(`CoCT upstream error: ${errObj.message || 'Unknown ArcGIS error'}`);
  }
  return payload;
}

function extractFeatureAttrs(feature: Record<string, unknown>): Record<string, unknown> {
  if (feature.properties && typeof feature.properties === 'object') {
    return feature.properties as Record<string, unknown>;
  }
  if (feature.attributes && typeof feature.attributes === 'object') {
    return feature.attributes as Record<string, unknown>;
  }
  return {};
}

export async function pollBuildingPlans(
  aoi: SpatialAoi,
  deps: {
    fetchImpl: typeof fetch;
    timeoutMs: number;
    maxRecordCount: number;
    endpoint: string;
  }
): Promise<Record<string, NormalizedRegisterRecord>> {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: [
      'Case_ID',
      'ERF_Number',
      'Suburb',
      'Case_Type',
      'Type_of_Work_Description',
      'Submission_Date',
      'Approval_Date',
      'Commencement_Date',
      'Completion_Date',
      'Building_Work_Value',
    ].join(','),
    geometryType: 'esriGeometryPolygon',
    spatialRel: 'esriSpatialRelIntersects',
    geometry: aoiToEsriPolygonGeometry(aoi),
    inSR: '4326',
    outSR: '4326',
    returnGeometry: 'true',
    resultRecordCount: String(clampRecordCount(deps.maxRecordCount)),
    f: 'json',
  });

  const payload = await fetchCoctJson(deps.endpoint, params, deps.fetchImpl, deps.timeoutMs);
  const features = Array.isArray(payload.features) ? payload.features : [];
  const records: Record<string, NormalizedRegisterRecord> = {};

  for (const rawFeature of features) {
    if (!rawFeature || typeof rawFeature !== 'object') continue;
    const feature = rawFeature as Record<string, unknown>;
    if (feature.geometry && !geometryIntersectsAoi(feature.geometry, aoi)) {
      continue;
    }
    const attrs = extractFeatureAttrs(feature);
    const caseId = asNonEmptyString(attrs.Case_ID ?? attrs.OBJECTID);
    const erfNumber = asNonEmptyString(attrs.ERF_Number) ?? 'Unknown';
    const suburb = asNonEmptyString(attrs.Suburb) ?? 'Cape Town';
    const recordKey = caseId ? `bp:${caseId}` : `bp:${erfNumber}:${suburb}`;

    records[recordKey] = {
      recordKey,
      erfNumber,
      allotmentArea: suburb,
      fields: {
        caseId: caseId,
        caseType: asNonEmptyString(attrs.Case_Type),
        workDescription: asNonEmptyString(attrs.Type_of_Work_Description),
        submissionDate: formatIsoOrValue(attrs.Submission_Date),
        approvalDate: formatIsoOrValue(attrs.Approval_Date),
        commencementDate: formatIsoOrValue(attrs.Commencement_Date),
        completionDate: formatIsoOrValue(attrs.Completion_Date),
        buildingWorkValue: asFiniteNumber(attrs.Building_Work_Value),
      },
    };
  }

  return records;
}

export async function pollHpozRegister(
  aoi: SpatialAoi,
  deps: {
    fetchImpl: typeof fetch;
    timeoutMs: number;
    maxRecordCount: number;
    endpoint: string;
  }
): Promise<Record<string, NormalizedRegisterRecord>> {
  const params = new URLSearchParams({
    where: '1=1',
    outFields:
      'OBJECTID,CNSR_AREA,GZT_NMBR,GZT_DATE,STTS,STMT_SGNF,HPO,GRD,ML,PLAN_NMBR,FILE_NMBR,SPCL_PRVS',
    geometryType: 'esriGeometryPolygon',
    spatialRel: 'esriSpatialRelIntersects',
    geometry: aoiToEsriPolygonGeometry(aoi),
    inSR: '4326',
    outSR: '4326',
    returnGeometry: 'true',
    geometryPrecision: '6',
    resultRecordCount: String(clampRecordCount(deps.maxRecordCount)),
    f: 'geojson',
  });

  const payload = await fetchCoctJson(deps.endpoint, params, deps.fetchImpl, deps.timeoutMs);
  const features = Array.isArray(payload.features) ? payload.features : [];
  const records: Record<string, NormalizedRegisterRecord> = {};

  for (const rawFeature of features) {
    if (!rawFeature || typeof rawFeature !== 'object') continue;
    const feature = rawFeature as Record<string, unknown>;
    if (!feature.geometry || !geometryIntersectsAoi(feature.geometry, aoi)) {
      continue;
    }
    const attrs = extractFeatureAttrs(feature);
    const objectId = asNonEmptyString(attrs.OBJECTID ?? feature.id);
    const areaName = asNonEmptyString(attrs.CNSR_AREA) ?? 'Cape Town HPOZ';
    const recordKey = objectId ? `hpoz:${objectId}` : `hpoz:${areaName}`;

    records[recordKey] = {
      recordKey,
      erfNumber: asNonEmptyString(attrs.ERF_Number ?? attrs.PRTY_NMBR) ?? areaName,
      allotmentArea: areaName,
      fields: {
        conservationArea: areaName,
        gazetteNumber: asNonEmptyString(attrs.GZT_NMBR),
        gazetteDate: formatIsoOrValue(attrs.GZT_DATE),
        status: asNonEmptyString(attrs.STTS),
        hpo: asNonEmptyString(attrs.HPO),
        grade: asNonEmptyString(attrs.GRD),
        specialProvisions: asNonEmptyString(attrs.SPCL_PRVS),
      },
    };
  }

  return records;
}

export async function pollCoctPropertyAndZoning(
  aoi: SpatialAoi,
  deps: {
    fetchImpl: typeof fetch;
    timeoutMs: number;
    maxRecordCount: number;
    propertyEndpoint: string;
    zoningEndpoint: string;
  }
): Promise<Record<string, NormalizedRegisterRecord>> {
  const esriGeometry = aoiToEsriPolygonGeometry(aoi);
  const recordLimit = String(clampRecordCount(deps.maxRecordCount));

  const propertyParams = new URLSearchParams({
    where: '1=1',
    outFields: CCT_PARCEL_OUT_FIELDS.join(','),
    geometryType: 'esriGeometryPolygon',
    spatialRel: 'esriSpatialRelIntersects',
    geometry: esriGeometry,
    inSR: '4326',
    outSR: '4326',
    returnGeometry: 'true',
    resultRecordCount: recordLimit,
    f: 'geojson',
  });

  const zoningParams = new URLSearchParams({
    where: '1=1',
    outFields: '*',
    geometryType: 'esriGeometryPolygon',
    spatialRel: 'esriSpatialRelIntersects',
    geometry: esriGeometry,
    inSR: '4326',
    outSR: '4326',
    returnGeometry: 'true',
    resultRecordCount: recordLimit,
    f: 'geojson',
  });

  const [propertyPayload, zoningPayload] = await Promise.all([
    fetchCoctJson(deps.propertyEndpoint, propertyParams, deps.fetchImpl, deps.timeoutMs),
    fetchCoctJson(deps.zoningEndpoint, zoningParams, deps.fetchImpl, deps.timeoutMs),
  ]);

  const records: Record<string, NormalizedRegisterRecord> = {};

  const propertyFeatures = Array.isArray(propertyPayload.features) ? propertyPayload.features : [];
  for (const rawFeature of propertyFeatures) {
    if (!rawFeature || typeof rawFeature !== 'object') continue;
    const feature = rawFeature as Record<string, unknown>;
    if (feature.geometry && !geometryIntersectsAoi(feature.geometry, aoi)) {
      continue;
    }
    const attrs = extractFeatureAttrs(feature);
    const parcelKey = asNonEmptyString(attrs.SL_LAND_PRCL_KEY ?? attrs.SG26_CODE);
    const erfNumber = asNonEmptyString(attrs.PRTY_NMBR) ?? parcelKey ?? 'Unknown';
    const suburb = asNonEmptyString(attrs.OFC_SBRB_NAME) ?? 'Cape Town';
    const recordKey = parcelKey ? `parcel:${parcelKey}` : `parcel:${erfNumber}:${suburb}`;

    records[recordKey] = {
      recordKey,
      erfNumber,
      allotmentArea: suburb,
      fields: {
        zoning: asNonEmptyString(attrs.ZONING),
        legalStatus: asNonEmptyString(attrs.LU_LGL_STS_DSCR),
        wardName: asNonEmptyString(attrs.WARD_NAME),
        streetName: asNonEmptyString(attrs.STR_NAME),
      },
    };
  }

  const zoningFeatures = Array.isArray(zoningPayload.features) ? zoningPayload.features : [];
  for (const rawFeature of zoningFeatures) {
    if (!rawFeature || typeof rawFeature !== 'object') continue;
    const feature = rawFeature as Record<string, unknown>;
    if (feature.geometry && !geometryIntersectsAoi(feature.geometry, aoi)) {
      continue;
    }
    const attrs = extractFeatureAttrs(feature);
    const zoneId = asNonEmptyString(
      attrs.OBJECTID ?? attrs.SL_LAND_PRCL_KEY ?? attrs.SG26_CODE ?? feature.id
    );
    const erfNumber = asNonEmptyString(attrs.PRTY_NMBR ?? attrs.ERF_NO) ?? zoneId ?? 'Unknown';
    const suburb = asNonEmptyString(attrs.OFC_SBRB_NAME ?? attrs.SUBURB) ?? 'Cape Town';
    const zoningCode = asNonEmptyString(
      attrs.ZONING ?? attrs.ZONE_CODE ?? attrs.INT_ZONE_CODE ?? attrs.ZON_CODE
    );
    const recordKey = zoneId ? `zoning:${zoneId}` : `zoning:${erfNumber}:${suburb}`;

    records[recordKey] = {
      recordKey,
      erfNumber,
      allotmentArea: suburb,
      fields: {
        zoning: zoningCode,
        zoningDescription: asNonEmptyString(attrs.DESCRIPTION ?? attrs.ZON_DESC),
      },
    };
  }

  return records;
}

function erfIntersectsAoi(erfData: Record<string, unknown>, aoi: SpatialAoi): boolean {
  if (erfData.geometry && geometryIntersectsAoi(erfData.geometry, aoi)) {
    return true;
  }
  const candidatePoints: unknown[] = [
    erfData.location,
    erfData.centroid,
    erfData.coordinates,
    erfData.lng !== undefined && erfData.lat !== undefined
      ? [erfData.lng, erfData.lat]
      : undefined,
    erfData.longitude !== undefined && erfData.latitude !== undefined
      ? [erfData.longitude, erfData.latitude]
      : undefined,
  ];
  for (const candidate of candidatePoints) {
    const pt = extractValidLngLat(candidate);
    if (pt && pointIntersectsAoi(pt, aoi)) {
      return true;
    }
  }
  return false;
}

export interface PollErfValuationsOptions {
  ownerResolved?: boolean;
  ownerExists?: boolean;
  ownerTenantId?: string | null;
  erfDocs?: SpatialErfDoc[];
  tenantErfCache?: Map<string, Promise<SpatialErfDoc[]>>;
  tenantBucketProbeCache?: Map<string, Promise<boolean>>;
}

export type PollErfValuationsPreloaded = PollErfValuationsOptions;

export async function pollErfValuations(
  aoi: SpatialAoi,
  ownerUid: string,
  adapter: SpatialMonitoringDbAdapter,
  options?: PollErfValuationsOptions
): Promise<{ records: Record<string, NormalizedRegisterRecord>; ownerTenantId: string | null }> {
  let ownerTenantId: string | null = null;
  if (options?.ownerResolved || options?.ownerExists !== undefined) {
    if (options.ownerExists === false) {
      // Fail closed when owner user document is missing
      return { records: {}, ownerTenantId: null };
    }
    ownerTenantId = options.ownerTenantId ?? null;
  } else {
    const userSnap = await adapter.getUserDoc(ownerUid);
    if (!userSnap || !userSnap.exists) {
      // Fail closed when owner user document is missing
      return { records: {}, ownerTenantId: null };
    }

    const rawTenant = userSnap.data()?.tenantId;
    ownerTenantId = typeof rawTenant === 'string' && rawTenant.trim() ? rawTenant.trim() : null;
  }

  const tenantCacheKey = ownerTenantId ?? '';
  const readCachedTenantErfs = (): Promise<SpatialErfDoc[]> => {
    const cache = options?.tenantErfCache;
    if (cache) {
      let pending = cache.get(tenantCacheKey);
      if (!pending) {
        pending = adapter.getErfsForTenant(ownerTenantId).catch((err: unknown) => {
          cache.delete(tenantCacheKey);
          throw err;
        });
        cache.set(tenantCacheKey, pending);
      }
      return pending;
    }
    return adapter.getErfsForTenant(ownerTenantId);
  };

  let erfDocs: SpatialErfDoc[];
  if (options?.erfDocs !== undefined) {
    erfDocs = options.erfDocs;
  } else {
    const aoiBuckets = aoiToSpatialBuckets(aoi);

    if (
      adapter.getErfsForTenantBySpatialBuckets &&
      aoiBuckets.length > 0 &&
      aoiBuckets.length <= MAX_SPATIAL_BUCKET_QUERY_KEYS
    ) {
      const bucketedDocs = await adapter.getErfsForTenantBySpatialBuckets(
        ownerTenantId,
        aoiBuckets
      );
      if (bucketedDocs.length > 0) {
        erfDocs = bucketedDocs;
      } else if (adapter.tenantHasSpatialBucketedErfs) {
        let hasBuckets: boolean;
        const probeCache = options?.tenantBucketProbeCache;
        if (probeCache) {
          let pendingProbe = probeCache.get(tenantCacheKey);
          if (!pendingProbe) {
            pendingProbe = adapter
              .tenantHasSpatialBucketedErfs(ownerTenantId)
              .catch((err: unknown) => {
                probeCache.delete(tenantCacheKey);
                throw err;
              });
            probeCache.set(tenantCacheKey, pendingProbe);
          }
          hasBuckets = await pendingProbe;
        } else {
          hasBuckets = await adapter.tenantHasSpatialBucketedErfs(ownerTenantId);
        }
        erfDocs = hasBuckets ? [] : await readCachedTenantErfs();
      } else {
        erfDocs = await readCachedTenantErfs();
      }
    } else {
      erfDocs = await readCachedTenantErfs();
    }
  }
  const records: Record<string, NormalizedRegisterRecord> = {};

  for (const doc of erfDocs) {
    const data = doc.data();
    if (!data) continue;

    // Defense-in-depth tenant isolation check: fail closed on any cross-tenant erf
    const erfTenantId =
      typeof data.tenantId === 'string' && data.tenantId.trim() ? data.tenantId.trim() : '';
    if (erfTenantId.length > 0 && erfTenantId !== ownerTenantId) {
      continue;
    }

    if (!erfIntersectsAoi(data, aoi)) {
      continue;
    }

    const askingPrice = asFiniteNumber(data.askingPrice);
    const lastValuation = asFiniteNumber(data.lastValuation);
    const landValue = asFiniteNumber(data.landValue);
    if (askingPrice === null && lastValuation === null && landValue === null) {
      continue;
    }

    const erfNumber = asNonEmptyString(data.erfNumber) ?? doc.id;
    const allotmentArea = asNonEmptyString(data.allotmentArea) ?? 'Cape Town';
    const recordKey = `erf:${doc.id}`;

    records[recordKey] = {
      recordKey,
      erfNumber,
      allotmentArea,
      fields: {
        askingPrice,
        lastValuation,
        landValue,
      },
    };
  }

  return { records, ownerTenantId };
}

export function extractWatchlistMonitoringConfig(data: Record<string, unknown>): {
  ownerUid: string;
  alertsEnabled: boolean;
  cadence: MonitoringCadence | undefined;
  rawAoi: unknown;
  registers: MonitoredRegister[];
} {
  const filters = (data.filters && typeof data.filters === 'object'
    ? data.filters
    : {}) as Record<string, unknown>;

  const ownerUid = typeof data.ownerUid === 'string' ? data.ownerUid.trim() : '';
  const alertsEnabled = data.alertsEnabled !== false;

  const rawCadence = data.monitoringCadence ?? filters.monitoringCadence;
  const cadence: MonitoringCadence | undefined =
    rawCadence === 'daily' || rawCadence === 'weekly' || rawCadence === 'paused'
      ? rawCadence
      : undefined;

  const rawAoi = data.spatialAoi ?? filters.spatialAoi;

  const rawRegisters = Array.isArray(data.monitoredRegisters)
    ? data.monitoredRegisters
    : Array.isArray(filters.monitoredRegisters)
      ? filters.monitoredRegisters
      : [];

  const validRegisterSet = new Set<MonitoredRegister>([
    'building_plans',
    'hpoz_gazette',
    'coct_property_zoning',
    'erf_valuations',
  ]);
  const registers = Array.from(
    new Set(
      rawRegisters.filter(
        (r): r is MonitoredRegister =>
          typeof r === 'string' && validRegisterSet.has(r as MonitoredRegister)
      )
    )
  );

  return { ownerUid, alertsEnabled, cadence, rawAoi, registers };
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

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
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

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export function createSpatialMonitoringFirestoreAdapter(
  db: Firestore
): SpatialMonitoringDbAdapter {
  return {
    getWatchlists: async () => {
      // Never query `.where('tenantId', ...)` on `watchlists` (ownerUid-scoped contract)
      const collection = db.collection('watchlists');
      const query =
        typeof collection.select === 'function'
          ? collection.select(...WATCHLIST_MONITORING_SELECT_FIELDS)
          : collection;
      const snap = await query.get();
      return snap.docs as SpatialWatchlistDoc[];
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
    getErfsForTenant: async (tenantId: string | null) => {
      // Legacy user without tenantId: only inspect legacy public erfs (tenantId == '')
      const baseQuery = db.collection('erfs').where('tenantId', '==', tenantId ?? '');
      const query =
        typeof baseQuery.select === 'function'
          ? baseQuery.select(...ERF_VALUATION_SELECT_FIELDS)
          : baseQuery;
      const snap = await query.get();
      return snap.docs as SpatialErfDoc[];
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
      const baseQuery = db.collection('match_logs').where('watchlistId', '==', watchlistId);
      const query =
        typeof baseQuery.select === 'function' ? baseQuery.select('changeHash') : baseQuery;
      const snap = await query.get();
      const hashes = new Set<string>();
      for (const doc of snap.docs) {
        const hash = doc.data()?.changeHash;
        if (typeof hash === 'string' && hash.length > 0) {
          hashes.add(hash);
        }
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

interface ProcessWatchlistContext {
  adapter: SpatialMonitoringDbAdapter;
  fetchImpl: typeof fetch;
  nowDate: Date;
  nowIso: string;
  timeoutMs: number;
  maxRecordCount: number;
  endpoints: typeof COCT_MONITORING_ENDPOINTS;
  ownerInfoCache: Map<string, Promise<{ exists: boolean; tenantId: string | null }>>;
  tenantErfCache: Map<string, Promise<SpatialErfDoc[]>>;
  tenantBucketProbeCache: Map<string, Promise<boolean>>;
}

async function processWatchlistDocument(
  doc: SpatialWatchlistDoc,
  ctx: ProcessWatchlistContext
): Promise<WorkerRunResult> {
  const {
    adapter,
    fetchImpl,
    nowDate,
    nowIso,
    timeoutMs,
    maxRecordCount,
    endpoints,
    ownerInfoCache,
    tenantErfCache,
    tenantBucketProbeCache,
  } = ctx;

  const data = doc.data();
  if (!data) {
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
  if (
    !config.ownerUid ||
    !config.alertsEnabled ||
    !config.cadence ||
    config.cadence === 'paused' ||
    config.registers.length === 0 ||
    !config.rawAoi
  ) {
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

  const aoiValidation = validateSpatialAoi(config.rawAoi);
  if (!aoiValidation.valid || !aoiValidation.normalized) {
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

  const aoi = aoiValidation.normalized;
  const cadence = config.cadence;

  // Read all register snapshots in parallel before deciding what is due
  const snapshotEntries = await Promise.all(
    config.registers.map(async (register) => {
      const snapshotId = buildSnapshotId(doc.id, register);
      const prevSnapshot = await adapter.getSnapshot(snapshotId);
      return { register, snapshotId, prevSnapshot };
    })
  );

  const dueEntries = snapshotEntries.filter((entry) =>
    isWatchlistDue(cadence, entry.prevSnapshot?.lastSuccessAt, nowDate)
  );

  const registerLastSuccess = new Map<MonitoredRegister, string | undefined>();
  for (const entry of snapshotEntries) {
    registerLastSuccess.set(entry.register, entry.prevSnapshot?.lastSuccessAt);
  }

  let alertsWritten = 0;
  let upstreamErrors = 0;

  if (dueEntries.length > 0) {
    // Resolve owner tenant once per unique ownerUid across the run / parallel register polls
    const resolveOwner = (): Promise<{ exists: boolean; tenantId: string | null }> => {
      const existing = ownerInfoCache.get(config.ownerUid);
      if (existing) {
        return existing;
      }
      const promise = adapter
        .getUserDoc(config.ownerUid)
        .then((userSnap) => {
          if (!userSnap || !userSnap.exists) {
            return { exists: false, tenantId: null };
          }
          const rawTenant = userSnap.data()?.tenantId;
          const tenantId =
            typeof rawTenant === 'string' && rawTenant.trim().length > 0
              ? rawTenant.trim()
              : null;
          return { exists: true, tenantId };
        })
        .catch((err: unknown) => {
          ownerInfoCache.delete(config.ownerUid);
          throw err;
        });
      ownerInfoCache.set(config.ownerUid, promise);
      return promise;
    };

    // Prefer deterministic keyed writes; defer legacy hash scan until candidate diffs exist
    const useKeyedLogs = Boolean(adapter.createMatchLogIfAbsent);
    const keyedSeenHashes = new Set<string>();
    const legacyCandidateEntries: Array<{
      diff: RegisterDiffItem;
      ownerTenantId: string | null;
    }> = [];

    const pendingSnapshots: Array<{
      register: MonitoredRegister;
      snapshotId: string;
      snapshot: MonitorSnapshotDoc;
    }> = [];

    // Poll all due registers in parallel
    await Promise.all(
      dueEntries.map(async ({ register, snapshotId, prevSnapshot }) => {
        try {
          let currentRecords: Record<string, NormalizedRegisterRecord> = {};
          let ownerTenantId: string | null = null;

          if (register === 'building_plans') {
            const [records, owner] = await Promise.all([
              pollBuildingPlans(aoi, {
                fetchImpl,
                timeoutMs,
                maxRecordCount,
                endpoint: endpoints.buildingPlans,
              }),
              resolveOwner(),
            ]);
            currentRecords = records;
            ownerTenantId = owner.tenantId;
          } else if (register === 'hpoz_gazette') {
            const [records, owner] = await Promise.all([
              pollHpozRegister(aoi, {
                fetchImpl,
                timeoutMs,
                maxRecordCount,
                endpoint: endpoints.hpoz,
              }),
              resolveOwner(),
            ]);
            currentRecords = records;
            ownerTenantId = owner.tenantId;
          } else if (register === 'coct_property_zoning') {
            const [records, owner] = await Promise.all([
              pollCoctPropertyAndZoning(aoi, {
                fetchImpl,
                timeoutMs,
                maxRecordCount,
                propertyEndpoint: endpoints.property,
                zoningEndpoint: endpoints.zoning,
              }),
              resolveOwner(),
            ]);
            currentRecords = records;
            ownerTenantId = owner.tenantId;
          } else if (register === 'erf_valuations') {
            const owner = await resolveOwner();
            const result = await pollErfValuations(aoi, config.ownerUid, adapter, {
              ownerResolved: true,
              ownerExists: owner.exists,
              ownerTenantId: owner.tenantId,
              tenantErfCache,
              tenantBucketProbeCache,
            });
            currentRecords = result.records;
            ownerTenantId = result.ownerTenantId;
          }

          const boundedCurrentRecords = compactAndBoundSnapshotRecords(currentRecords);

          const diffs = computeRegisterDiff(
            doc.id,
            register,
            prevSnapshot?.records ?? {},
            boundedCurrentRecords,
            nowIso
          );

          for (const diff of diffs) {
            if (useKeyedLogs && adapter.createMatchLogIfAbsent) {
              if (keyedSeenHashes.has(diff.changeHash)) {
                continue;
              }
              keyedSeenHashes.add(diff.changeHash);
              const entry: Record<string, unknown> = {
                watchlistId: doc.id,
                ownerUid: config.ownerUid,
                erfNumber: diff.erfNumber,
                allotmentArea: diff.allotmentArea,
                matchedAt: nowIso,
                read: false,
                sourceRegister: diff.sourceRegister,
                changeSummary: diff.changeSummary,
                changeHash: diff.changeHash,
                retrievedAt: diff.retrievedAt,
              };
              if (ownerTenantId) {
                entry.tenantId = ownerTenantId;
              }
              if (adapter.hasMatchLogByHash) {
                const legacyExists = await adapter.hasMatchLogByHash(doc.id, diff.changeHash);
                if (legacyExists) {
                  continue;
                }
              }
              const docId = buildMatchLogDocId(doc.id, diff.changeHash);
              const created = await adapter.createMatchLogIfAbsent(docId, entry);
              if (created) {
                alertsWritten += 1;
              }
            } else {
              legacyCandidateEntries.push({ diff, ownerTenantId });
            }
          }

          const nextSnapshot: MonitorSnapshotDoc = {
            watchlistId: doc.id,
            ownerUid: config.ownerUid,
            ...(ownerTenantId ? { tenantId: ownerTenantId } : {}),
            register,
            records: boundedCurrentRecords,
            lastRunAt: nowIso,
            lastSuccessAt: nowIso,
            lastError: null,
            status: 'ok',
          };
          pendingSnapshots.push({ register, snapshotId, snapshot: nextSnapshot });
        } catch (err: unknown) {
          upstreamErrors += 1;
          const message = err instanceof Error ? err.message : 'Upstream register polling failed';
          // Preserve prior baseline snapshot records on failure and emit zero false alerts
          const preservedSnapshot: MonitorSnapshotDoc = {
            watchlistId: doc.id,
            ownerUid: config.ownerUid,
            ...(prevSnapshot?.tenantId ? { tenantId: prevSnapshot.tenantId } : {}),
            register,
            records: prevSnapshot?.records ?? {},
            lastRunAt: nowIso,
            ...(prevSnapshot?.lastSuccessAt ? { lastSuccessAt: prevSnapshot.lastSuccessAt } : {}),
            lastError: message,
            status: 'error',
          };
          try {
            await adapter.saveSnapshot(snapshotId, preservedSnapshot);
          } catch (snapshotErr: unknown) {
            console.error(
              `[spatialMonitoringAgent] Failed to persist error snapshot ${snapshotId}:`,
              snapshotErr instanceof Error ? snapshotErr.message : snapshotErr
            );
          }
        }
      })
    );

    if (!useKeyedLogs && legacyCandidateEntries.length > 0) {
      const existingHashes = await adapter.getExistingChangeHashes(doc.id);
      const seenHashes = new Set<string>(existingHashes);
      const legacyNewMatchLogs: Array<Record<string, unknown>> = [];

      for (const { diff, ownerTenantId } of legacyCandidateEntries) {
        if (seenHashes.has(diff.changeHash)) {
          continue;
        }
        seenHashes.add(diff.changeHash);
        const entry: Record<string, unknown> = {
          watchlistId: doc.id,
          ownerUid: config.ownerUid,
          erfNumber: diff.erfNumber,
          allotmentArea: diff.allotmentArea,
          matchedAt: nowIso,
          read: false,
          sourceRegister: diff.sourceRegister,
          changeSummary: diff.changeSummary,
          changeHash: diff.changeHash,
          retrievedAt: diff.retrievedAt,
        };
        if (ownerTenantId) {
          entry.tenantId = ownerTenantId;
        }
        legacyNewMatchLogs.push(entry);
      }

      if (legacyNewMatchLogs.length > 0) {
        await adapter.commitMatchLogs(legacyNewMatchLogs);
        alertsWritten += legacyNewMatchLogs.length;
      }
    }

    for (const { register, snapshotId, snapshot } of pendingSnapshots) {
      await adapter.saveSnapshot(snapshotId, snapshot);
      registerLastSuccess.set(register, nowIso);
    }
  }

  // Compute earliest nextDueAt across all configured registers:
  // - All succeeded -> advances by full cadence (now + DAY_MS / WEEK_MS)
  // - Partial/total failure -> preserves retry eligibility without re-polling succeeded registers
  let earliestNextDueAt: string | null = null;
  for (const register of config.registers) {
    const candidateDue = computeNextDueAt(cadence, registerLastSuccess.get(register), nowDate);
    if (candidateDue && (!earliestNextDueAt || candidateDue < earliestNextDueAt)) {
      earliestNextDueAt = candidateDue;
    }
  }

  if (adapter.saveMonitorState) {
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
        upstreamErrors === 0 && dueEntries.length > 0
          ? nowIso
          : (existingState?.lastSuccessAt ?? null),
      updatedAt: nowIso,
    };
    await adapter.saveMonitorState(doc.id, updatedState);
  }

  return {
    watchlistId: doc.id,
    status: 'evaluated',
    alertsWritten,
    upstreamErrors,
    registersPolled: dueEntries.length,
    nextDueAt: earliestNextDueAt,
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
  const endpoints = {
    ...COCT_MONITORING_ENDPOINTS,
    ...(deps.endpoints ?? {}),
  };

  let doc: SpatialWatchlistDoc | null = null;
  if (adapter.getWatchlistDoc) {
    doc = await adapter.getWatchlistDoc(watchlistId);
  } else {
    const all = await adapter.getWatchlists();
    doc = all.find((w) => w.id === watchlistId) ?? null;
  }

  if (!doc || !doc.data()) {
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

  return processWatchlistDocument(doc, {
    adapter,
    fetchImpl,
    nowDate,
    nowIso,
    timeoutMs,
    maxRecordCount,
    endpoints,
    ownerInfoCache: new Map<string, Promise<{ exists: boolean; tenantId: string | null }>>(),
    tenantErfCache: new Map<string, Promise<SpatialErfDoc[]>>(),
    tenantBucketProbeCache: new Map<string, Promise<boolean>>(),
  });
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
      } catch {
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
  const nowIso = nowDate.toISOString();
  const timeoutMs = clampTimeoutMs(deps.timeoutMs);
  const maxRecordCount = clampRecordCount(deps.maxResultRecordCount);
  const maxConcurrent = Math.max(1, deps.maxConcurrentWatchlists ?? MAX_CONCURRENT_WATCHLISTS);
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
  const ownerInfoCache = new Map<string, Promise<{ exists: boolean; tenantId: string | null }>>();
  const tenantErfCache = new Map<string, Promise<SpatialErfDoc[]>>();
  const tenantBucketProbeCache = new Map<string, Promise<boolean>>();
  const watchlistDocs = await adapter.getWatchlists();

  await mapWithConcurrency(watchlistDocs, maxConcurrent, async (doc) => {
    const result = await processWatchlistDocument(doc, {
      adapter,
      fetchImpl,
      nowDate,
      nowIso,
      timeoutMs,
      maxRecordCount,
      endpoints,
      ownerInfoCache,
      tenantErfCache,
      tenantBucketProbeCache,
    });

    if (result.status === 'skipped' || result.status === 'missing') {
      summary.skippedWatchlists += 1;
    } else if (result.status === 'invalid_aoi') {
      summary.invalidAoiWatchlists += 1;
    } else {
      summary.evaluatedWatchlists += 1;
      summary.alertsWritten += result.alertsWritten;
      summary.upstreamErrors += result.upstreamErrors;
    }
  });

  return summary;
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
    await dispatchDueWatchlists();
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
    const watchlistId = typeof req.data?.watchlistId === 'string' ? req.data.watchlistId.trim() : '';
    if (!watchlistId) {
      return;
    }
    await runWatchlistMonitoringWorker(watchlistId);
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
