/**
 * ============================================================
 * FILE: functions/src/spatialMonitoringCore.ts
 * PURPOSE:
 *   Canonical, shared spatial watchlist monitoring engine invoked by both
 *   the Express on-demand/batch monitoring service (`watchlistMonitorService.ts`)
 *   and the scheduled Cloud Function (`spatialMonitoringAgent.ts`).
 *
 * RESPONSIBILITIES:
 *   - Normalize canonical (`spatialAoi`, `monitoredRegisters`, `monitoringCadence`)
 *     and legacy (`filters.bbox`, `filters.externalRegisters`) watchlist configs
 *   - Enforce outbound HTTPS host allowlist (`services6.arcgis.com`,
 *     `citymaps.capetown.gov.za`, `esapqa.capetown.gov.za`), EPSG:4326
 *     coordinate guards, bounded timeouts, bounded `resultOffset` pagination,
 *     and `resultRecordCount <= 200`
 *   - Resolve intersecting CoCT cadastre parcels (`Property/FeatureServer/0`)
 *     with fail-closed geometry checks before querying the non-spatial
 *     Building Plan Approvals table via sanitized batched `ERF_Number IN (...)`
 *     clauses and `(ERF_Number, normalizedSuburb)` post-filtering
 *   - Poll CoCT Building Plan Approvals, HPOZ Gazettes (citymaps primary with
 *     sequential esapqa fallback), CoCT Property & Zoning, and cursor-paginated
 *     tenant-scoped Firestore `erfs` valuations
 *   - Compute deterministic 64-character SHA-256 `changeHash` diffs against
 *     unified `watchlist_monitor_snapshots/{watchlistId}__{register}` baselines
 *   - Preserve prior snapshot baselines on upstream failures so transient CoCT
 *     outages emit zero false alerts
 *   - Enforce fail-closed `/users/{ownerUid}.tenantId` tenant verification
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TypeScript core (Node `node:crypto` + `./spatialMonitoringGeometry`)
 *   with zero Firebase SDK runtime imports, compatible with both root Node ESM
 *   builds (`tsx` / `esbuild`) and `functions/tsconfig.json` CommonJS builds.
 *
 * KEY ELEMENTS:
 *   - evaluateWatchlistMonitoring, extractWatchlistMonitoringConfig
 *   - computeDeterministicHash, computeRegisterDiff, buildSnapshotId, isWatchlistDue
 *   - normalizeErfNumber, normalizeSuburbLabel, resolveIntersectingParcels
 *   - pollBuildingPlans, pollHpozRegister, pollCoctPropertyAndZoning, pollErfValuations
 *   - SpatialMonitoringDbAdapter, MonitorSnapshotDoc, WatchlistEvaluationResult
 *
 * DEPENDENCIES:
 *   - node:crypto (createHash)
 *   - ./spatialMonitoringGeometry
 *
 * DATA FLOW:
 *   Input:  Watchlist docs, DB adapter, fetch implementation, optional overrides
 *   Output: Persisted `watchlist_monitor_snapshots` docs, deduplicated `match_logs`,
 *           and structured WatchlistEvaluationResult summaries
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Replaced spatial Building_Plan_Approvals queries with a two-stage
 *     cadastre spatial join (`Property/FeatureServer/0` -> batched `ERF_Number IN (...)`
 *     with `returnGeometry=false`, `orderByFields`, and `(ERF_Number, normalizedSuburb)`
 *     post-filtering), added bounded `resultOffset` pagination with truncation metadata,
 *     added `citymaps.capetown.gov.za` -> `esapqa.capetown.gov.za` HPOZ failover, and
 *     enforced fail-closed geometry checks on all spatial layers.
 *   - 2027-01-01: Added optional spatial-bucketed `erfs` query support, keyed
 *     `match_logs` creation (`buildMatchLogDocId` / `createMatchLogIfAbsent` /
 *     `hasMatchLogByHash`), `watchlist_monitor_state` adapter contracts, and
 *     `registerLastSuccessAt` reporting for Cloud Tasks fan-out workers.
 *   - 2026-12-31: Integrated PR #1880 hardening into the shared core:
 *     deterministic `match_logs` IDs (`buildDeterministicMatchLogId`),
 *     compacted/size-bounded `watchlist_monitor_snapshots` records,
 *     commit-before-snapshot ordering, and isolated catch-block error writes.
 *   - 2026-12-30: Created unified spatial monitoring core consolidating Express
 *     and Cloud Function monitoring engines onto 64-char SHA-256 hashes,
 *     `watchlist_monitor_snapshots`, and cursor-paginated Firestore reads.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of `firebase-admin` / `firebase-functions` runtime
 *     imports and free of `.ts` import extensions so CommonJS `tsc` succeeds.
 *   - Never include VALUATION/MARKET_VALUATION in CoCT Property outFields.
 * ============================================================
 */

import { createHash } from 'node:crypto';
import {
  aoiToEsriQueryGeometry,
  aoiToSpatialBuckets,
  extractValidLngLat,
  geometryIntersectsAoi,
  normalizeMonitoredRegisters,
  pointIntersectsAoi,
  validateSpatialAoi,
  type MonitoredRegister,
  type MonitoringCadence,
  type SpatialAoi,
} from './spatialMonitoringGeometry';

export const ALLOWED_MONITORING_HOSTS = new Set<string>([
  'services6.arcgis.com',
  'citymaps.capetown.gov.za',
  'esapqa.capetown.gov.za',
]);

export interface CoctMonitoringEndpoints {
  readonly buildingPlans: string;
  readonly hpoz: string | readonly string[];
  readonly property: string;
  readonly zoning: string;
}

export const COCT_MONITORING_ENDPOINTS = {
  buildingPlans:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0/query',
  hpoz: [
    'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3/query',
    'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3/query',
  ] as const,
  property:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query',
  zoning:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0/query',
} as const satisfies CoctMonitoringEndpoints;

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
export const MAX_BUILDING_PLAN_ERF_BATCH_SIZE = 100;
export const DEFAULT_MAX_REGISTER_PAGES = 5;
export const DEFAULT_MAX_REGISTER_RECORDS = 1_000;
export const BUILDING_PLANS_ORDER_BY_FIELDS =
  'Approval_Date DESC, Submission_Date DESC, ObjectId DESC';
export const MAX_SNAPSHOT_RECORDS = 250;
export const MAX_SNAPSHOT_BYTES = 512 * 1024;
const MAX_SNAPSHOT_FIELD_LENGTH = 200;
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 10_000;
export const MIN_UPSTREAM_TIMEOUT_MS = 8_000;
export const MAX_UPSTREAM_TIMEOUT_MS = 12_000;
export const MAX_CONCURRENT_WATCHLISTS = 5;
export const DEFAULT_WATCHLISTS_PAGE_SIZE = 50;
export const DEFAULT_ERFS_PAGE_SIZE = 200;
export const DEFAULT_EXISTING_HASHES_PAGE_SIZE = 500;
export const FIRESTORE_BATCH_WRITE_LIMIT = 500;
export const FIRESTORE_ARRAY_CONTAINS_ANY_LIMIT = 30;
export const MAX_SPATIAL_BUCKET_QUERY_KEYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

const LEGACY_BBOX_DEFAULT_REGISTERS: readonly MonitoredRegister[] = [
  'building_plans',
  'coct_property_zoning',
];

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
  truncated?: boolean;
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

export interface PaginatedDocsResult<T> {
  docs: T[];
  nextCursor: string | null;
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

export interface SpatialMonitoringDbAdapter {
  /** Cursor-paginated watchlists scan (never queries .where('tenantId')). */
  listWatchlistsPage?: (
    limit: number,
    cursor?: string
  ) => Promise<PaginatedDocsResult<SpatialWatchlistDoc>>;
  /** Legacy fallback for test mocks; production adapter uses listWatchlistsPage. */
  getWatchlists?: () => Promise<SpatialWatchlistDoc[]>;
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
  /** Cursor-paginated tenant-scoped erfs scan. */
  listErfsForTenantPage?: (
    tenantId: string | null,
    limit: number,
    cursor?: string
  ) => Promise<PaginatedDocsResult<SpatialErfDoc>>;
  /** Legacy fallback for test mocks; production adapter uses listErfsForTenantPage. */
  getErfsForTenant?: (tenantId: string | null) => Promise<SpatialErfDoc[]>;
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

export interface WatchlistMonitoringConfig {
  ownerUid: string;
  alertsEnabled: boolean;
  cadence: MonitoringCadence | undefined;
  rawAoi: unknown;
  registers: MonitoredRegister[];
  filters: Record<string, unknown>;
}

export interface WatchlistEvaluationOverrides {
  spatialAoi?: unknown;
  bbox?: unknown;
  monitoredRegisters?: unknown;
  externalRegisters?: unknown;
}

export interface PollErfValuationsPreloaded {
  ownerResolved?: boolean;
  ownerExists?: boolean;
  ownerTenantId?: string | null;
  erfDocs?: SpatialErfDoc[];
  tenantErfCache?: Map<string, Promise<SpatialErfDoc[]>>;
  tenantBucketProbeCache?: Map<string, Promise<boolean>>;
  runCache?: SpatialMonitoringRunCache;
}

export type PollErfValuationsOptions = PollErfValuationsPreloaded;

export interface SpatialMonitoringOwnerInfo {
  exists: boolean;
  tenantId: string | null;
}

export interface SpatialMonitoringRunCache {
  getOwnerInfo: (ownerUid: string) => Promise<SpatialMonitoringOwnerInfo>;
  getTenantErfs: (tenantId: string | null) => Promise<SpatialErfDoc[]>;
  tenantHasSpatialBuckets?: (tenantId: string | null) => Promise<boolean>;
}

export interface WatchlistEvaluationOptions {
  mode: 'manual' | 'scheduled' | 'batch';
  adapter: SpatialMonitoringDbAdapter;
  fetchImpl: typeof fetch;
  nowDate: Date;
  timeoutMs: number;
  maxRecordCount: number;
  maxPages?: number;
  erfPageSize?: number;
  endpoints: CoctMonitoringEndpoints;
  overrides?: WatchlistEvaluationOverrides;
  runCache?: SpatialMonitoringRunCache;
}

export interface WatchlistEvaluationResult {
  watchlistId: string;
  ownerUid: string;
  skipped: boolean;
  skipReason?: string;
  invalidAoi?: boolean;
  invalidAoiError?: string;
  baselineInitialized: boolean;
  registersChecked: MonitoredRegister[];
  truncatedRegisters?: MonitoredRegister[];
  createdMatchLogs: number;
  upstreamErrors: string[];
  registerLastSuccessAt?: Partial<Record<MonitoredRegister, string>>;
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

export function clampMaxPages(maxPages?: number): number {
  if (typeof maxPages !== 'number' || !Number.isFinite(maxPages) || maxPages <= 0) {
    return DEFAULT_MAX_REGISTER_PAGES;
  }
  return Math.max(1, Math.min(Math.floor(maxPages), 20));
}

/**
 * Strictly validates and normalizes a cadastral/register ERF number to a plain
 * positive integer string so untrusted upstream strings can never inject SQL
 * into ArcGIS `ERF_Number IN (...)` predicates. Accepts plain digits or CoCT
 * remainder suffixes such as "20459-RE".
 */
export function normalizeErfNumber(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (raw.length === 0) return null;
  const match = /^(\d+)(?:\s*-\s*RE)?$/i.exec(raw);
  if (!match) return null;
  const parsed = Number(match[1]);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
  return String(parsed);
}

/**
 * Normalizes municipal suburb labels across CoCT datasets (e.g. "NYANGA (CAPE)"
 * vs "NYANGA") by stripping trailing parenthetical qualifiers, collapsing
 * whitespace, and uppercasing.
 */
export function normalizeSuburbLabel(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .trim()
    .replace(/\s*\(.*\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .toUpperCase();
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

/**
 * Computes a deterministic 64-character lowercase hex SHA-256 hash.
 * Shared identically by Express on-demand checks and scheduled Cloud Functions.
 */
export function computeDeterministicHash(parts: unknown): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function formatFieldValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') {
    return 'none';
  }
  return String(value);
}

function matchesAllotmentFilter(filters: Record<string, unknown>, suburb: string): boolean {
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
  if (!candidate || candidate === 'unknown' || candidate === 'cape town') return true;
  return targets.some((t) => candidate === t || candidate.includes(t) || t.includes(candidate));
}

function matchesZoningFilter(filters: Record<string, unknown>, zoningValue: string): boolean {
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

      const canonicalPayload = sortedFieldKeys.map((field) => [field, curr.fields[field]]);
      const changeHash = computeDeterministicHash({
        watchlistId,
        register,
        recordKey: key,
        kind: 'added',
        fields: canonicalPayload,
      });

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

    const changeHash = computeDeterministicHash({
      watchlistId,
      register,
      recordKey: key,
      kind: 'updated',
      changes: changedPairs,
    });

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

function normalizeEndpointCandidates(endpoint: string | readonly string[]): string[] {
  const candidates = (typeof endpoint === 'string' ? [endpoint] : [...endpoint])
    .map((u) => u.trim())
    .filter((u) => u.length > 0);
  if (candidates.length === 0) {
    throw new Error('No monitoring endpoint URL configured');
  }
  for (const candidate of candidates) {
    assertAllowedOutboundHost(candidate);
  }
  return candidates;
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

async function fetchCoctJsonWithFailover(
  endpoints: string | readonly string[],
  params: URLSearchParams,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<{ payload: Record<string, unknown>; endpointUsed: string }> {
  const candidates = normalizeEndpointCandidates(endpoints);
  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      const payload = await fetchCoctJson(candidate, params, fetchImpl, timeoutMs);
      return { payload, endpointUsed: candidate };
    } catch (err: unknown) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('CoCT upstream request failed across all configured endpoints');
}

interface PaginatedFetchResult {
  features: Record<string, unknown>[];
  truncated: boolean;
  pagesFetched: number;
}

async function fetchCoctPaginatedFeatures(
  endpoints: string | readonly string[],
  baseParams: URLSearchParams,
  options: {
    fetchImpl: typeof fetch;
    timeoutMs: number;
    maxPages?: number;
    maxRecords?: number;
  }
): Promise<PaginatedFetchResult> {
  const maxPages = clampMaxPages(options.maxPages);
  const maxRecords = Math.max(1, Math.floor(options.maxRecords ?? DEFAULT_MAX_REGISTER_RECORDS));
  const candidates = normalizeEndpointCandidates(endpoints);
  let orderedCandidates = candidates;
  const collected: Record<string, unknown>[] = [];
  let offset = 0;
  let pagesFetched = 0;
  let truncated = false;

  for (let page = 0; page < maxPages; page += 1) {
    const params = new URLSearchParams(baseParams);
    if (offset > 0) {
      params.set('resultOffset', String(offset));
    } else {
      params.delete('resultOffset');
    }

    const { payload, endpointUsed } = await fetchCoctJsonWithFailover(
      orderedCandidates,
      params,
      options.fetchImpl,
      options.timeoutMs
    );
    pagesFetched += 1;

    // Prefer the last-known-good host on subsequent pages while preserving fallback candidates
    if (orderedCandidates.length > 1 && orderedCandidates[0] !== endpointUsed) {
      orderedCandidates = [
        endpointUsed,
        ...orderedCandidates.filter((candidate) => candidate !== endpointUsed),
      ];
    }

    const pageFeatures = Array.isArray(payload.features)
      ? payload.features.filter(
          (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')
        )
      : [];

    for (const feature of pageFeatures) {
      if (collected.length >= maxRecords) {
        truncated = true;
        break;
      }
      collected.push(feature);
    }

    const exceeded = payload.exceededTransferLimit === true;
    if (!exceeded) {
      break;
    }

    if (pageFeatures.length === 0 || collected.length >= maxRecords || page + 1 >= maxPages) {
      truncated = true;
      break;
    }

    offset += pageFeatures.length;
  }

  return { features: collected, truncated, pagesFetched };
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

export interface ResolvedParcelQueryResult {
  features: Record<string, unknown>[];
  erfToSuburbs: Map<string, Set<string>>;
  truncated: boolean;
}

export async function resolveIntersectingParcels(
  aoi: SpatialAoi,
  deps: {
    fetchImpl: typeof fetch;
    timeoutMs: number;
    maxRecordCount: number;
    maxPages?: number;
    propertyEndpoint: string;
  }
): Promise<ResolvedParcelQueryResult> {
  const esriQuery = aoiToEsriQueryGeometry(aoi);
  const recordLimit = clampRecordCount(deps.maxRecordCount);
  const maxPages = clampMaxPages(deps.maxPages);

  const propertyParams = new URLSearchParams({
    where: '1=1',
    outFields: CCT_PARCEL_OUT_FIELDS.join(','),
    geometryType: esriQuery.geometryType,
    spatialRel: 'esriSpatialRelIntersects',
    geometry: esriQuery.geometry,
    inSR: '4326',
    outSR: '4326',
    returnGeometry: 'true',
    resultRecordCount: String(recordLimit),
    f: 'geojson',
  });

  const { features: rawFeatures, truncated } = await fetchCoctPaginatedFeatures(
    deps.propertyEndpoint,
    propertyParams,
    {
      fetchImpl: deps.fetchImpl,
      timeoutMs: deps.timeoutMs,
      maxPages,
      maxRecords: maxPages * recordLimit,
    }
  );

  const intersectingFeatures: Record<string, unknown>[] = [];
  const erfToSuburbs = new Map<string, Set<string>>();

  for (const feature of rawFeatures) {
    // Fail closed: spatial cadastre parcels must carry valid geometry intersecting the AOI
    if (!feature.geometry || !geometryIntersectsAoi(feature.geometry, aoi)) {
      continue;
    }
    intersectingFeatures.push(feature);

    const attrs = extractFeatureAttrs(feature);
    const normalizedErf = normalizeErfNumber(attrs.PRTY_NMBR);
    const normalizedSuburb = normalizeSuburbLabel(attrs.OFC_SBRB_NAME);
    if (normalizedErf && normalizedSuburb) {
      let suburbs = erfToSuburbs.get(normalizedErf);
      if (!suburbs) {
        suburbs = new Set<string>();
        erfToSuburbs.set(normalizedErf, suburbs);
      }
      suburbs.add(normalizedSuburb);
    }
  }

  return {
    features: intersectingFeatures,
    erfToSuburbs,
    truncated,
  };
}

export async function pollBuildingPlans(
  aoi: SpatialAoi,
  deps: {
    fetchImpl: typeof fetch;
    timeoutMs: number;
    maxRecordCount: number;
    endpoint: string;
    propertyEndpoint?: string;
    preloadedParcels?: ResolvedParcelQueryResult;
    maxPages?: number;
    filters?: Record<string, unknown>;
    meta?: { truncated: boolean };
  }
): Promise<Record<string, NormalizedRegisterRecord>> {
  const maxPages = clampMaxPages(deps.maxPages);
  const recordLimit = clampRecordCount(deps.maxRecordCount);
  const maxRecords = maxPages * recordLimit;

  const parcelResolution =
    deps.preloadedParcels ??
    (await resolveIntersectingParcels(aoi, {
      fetchImpl: deps.fetchImpl,
      timeoutMs: deps.timeoutMs,
      maxRecordCount: recordLimit,
      maxPages,
      propertyEndpoint: deps.propertyEndpoint ?? COCT_MONITORING_ENDPOINTS.property,
    }));

  let truncated = parcelResolution.truncated;
  const erfNumbers = Array.from(parcelResolution.erfToSuburbs.keys()).sort(
    (a, b) => Number(a) - Number(b)
  );

  if (erfNumbers.length === 0) {
    if (deps.meta) {
      deps.meta.truncated = truncated;
    }
    return {};
  }

  const records: Record<string, NormalizedRegisterRecord> = {};
  const filters = deps.filters ?? {};
  let remainingPages = maxPages;
  let remainingRecords = maxRecords;

  for (let i = 0; i < erfNumbers.length; i += MAX_BUILDING_PLAN_ERF_BATCH_SIZE) {
    if (remainingPages <= 0 || remainingRecords <= 0) {
      truncated = true;
      break;
    }

    const batch = erfNumbers
      .slice(i, i + MAX_BUILDING_PLAN_ERF_BATCH_SIZE)
      .filter((erf) => /^\d+$/.test(erf));
    if (batch.length === 0) continue;

    // Non-spatial ArcGIS Table query: omit spatial parameters and order newest first
    const params = new URLSearchParams({
      where: `ERF_Number IN (${batch.join(',')})`,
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
      orderByFields: BUILDING_PLANS_ORDER_BY_FIELDS,
      returnGeometry: 'false',
      resultRecordCount: String(recordLimit),
      f: 'json',
    });

    const pageResult = await fetchCoctPaginatedFeatures(deps.endpoint, params, {
      fetchImpl: deps.fetchImpl,
      timeoutMs: deps.timeoutMs,
      maxPages: remainingPages,
      maxRecords: remainingRecords,
    });

    remainingPages -= pageResult.pagesFetched;
    remainingRecords -= pageResult.features.length;
    if (pageResult.truncated) {
      truncated = true;
    }

    for (const feature of pageResult.features) {
      const attrs = extractFeatureAttrs(feature);
      const normalizedErf = normalizeErfNumber(attrs.ERF_Number);
      if (!normalizedErf) {
        continue;
      }
      const allowedSuburbs = parcelResolution.erfToSuburbs.get(normalizedErf);
      if (!allowedSuburbs || allowedSuburbs.size === 0) {
        continue;
      }

      const suburbRaw = asNonEmptyString(attrs.Suburb);
      const normalizedSuburb = normalizeSuburbLabel(suburbRaw);
      if (!normalizedSuburb || !allowedSuburbs.has(normalizedSuburb)) {
        continue;
      }

      const suburb = suburbRaw ?? normalizedSuburb;
      if (!matchesAllotmentFilter(filters, suburb)) {
        continue;
      }

      const caseId = asNonEmptyString(attrs.Case_ID ?? attrs.OBJECTID);
      const recordKey = caseId ? `bp:${caseId}` : `bp:${normalizedErf}:${normalizedSuburb}`;

      records[recordKey] = {
        recordKey,
        erfNumber: normalizedErf,
        allotmentArea: suburb,
        fields: {
          caseId,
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
  }

  if (deps.meta) {
    deps.meta.truncated = truncated;
  }

  return records;
}

export async function pollHpozRegister(
  aoi: SpatialAoi,
  deps: {
    fetchImpl: typeof fetch;
    timeoutMs: number;
    maxRecordCount: number;
    endpoint: string | readonly string[];
    maxPages?: number;
    meta?: { truncated: boolean };
  }
): Promise<Record<string, NormalizedRegisterRecord>> {
  const esriQuery = aoiToEsriQueryGeometry(aoi);
  const recordLimit = clampRecordCount(deps.maxRecordCount);
  const maxPages = clampMaxPages(deps.maxPages);
  const params = new URLSearchParams({
    where: '1=1',
    outFields:
      'OBJECTID,CNSR_AREA,GZT_NMBR,GZT_DATE,STTS,STMT_SGNF,HPO,GRD,ML,PLAN_NMBR,FILE_NMBR,SPCL_PRVS',
    geometryType: esriQuery.geometryType,
    spatialRel: 'esriSpatialRelIntersects',
    geometry: esriQuery.geometry,
    inSR: '4326',
    outSR: '4326',
    returnGeometry: 'true',
    geometryPrecision: '6',
    resultRecordCount: String(recordLimit),
    f: 'geojson',
  });

  const { features, truncated } = await fetchCoctPaginatedFeatures(deps.endpoint, params, {
    fetchImpl: deps.fetchImpl,
    timeoutMs: deps.timeoutMs,
    maxPages,
    maxRecords: maxPages * recordLimit,
  });

  if (deps.meta) {
    deps.meta.truncated = truncated;
  }

  const records: Record<string, NormalizedRegisterRecord> = {};

  for (const feature of features) {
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
    preloadedParcels?: ResolvedParcelQueryResult | Promise<ResolvedParcelQueryResult>;
    maxPages?: number;
    filters?: Record<string, unknown>;
    meta?: { truncated: boolean };
  }
): Promise<Record<string, NormalizedRegisterRecord>> {
  const esriQuery = aoiToEsriQueryGeometry(aoi);
  const recordLimit = clampRecordCount(deps.maxRecordCount);
  const maxPages = clampMaxPages(deps.maxPages);
  const filters = deps.filters ?? {};

  const zoningParams = new URLSearchParams({
    where: '1=1',
    outFields: '*',
    geometryType: esriQuery.geometryType,
    spatialRel: 'esriSpatialRelIntersects',
    geometry: esriQuery.geometry,
    inSR: '4326',
    outSR: '4326',
    returnGeometry: 'true',
    resultRecordCount: String(recordLimit),
    f: 'geojson',
  });

  const [parcelResolution, zoningPageResult] = await Promise.all([
    deps.preloadedParcels
      ? Promise.resolve(deps.preloadedParcels)
      : resolveIntersectingParcels(aoi, {
          fetchImpl: deps.fetchImpl,
          timeoutMs: deps.timeoutMs,
          maxRecordCount: recordLimit,
          maxPages,
          propertyEndpoint: deps.propertyEndpoint,
        }),
    fetchCoctPaginatedFeatures(deps.zoningEndpoint, zoningParams, {
      fetchImpl: deps.fetchImpl,
      timeoutMs: deps.timeoutMs,
      maxPages,
      maxRecords: maxPages * recordLimit,
    }),
  ]);

  if (deps.meta) {
    deps.meta.truncated = parcelResolution.truncated || zoningPageResult.truncated;
  }

  const records: Record<string, NormalizedRegisterRecord> = {};
  const parcelKeyToRecordKey = new Map<string, string>();

  for (const feature of parcelResolution.features) {
    if (!feature.geometry || !geometryIntersectsAoi(feature.geometry, aoi)) {
      continue;
    }
    const attrs = extractFeatureAttrs(feature);
    const parcelKey = asNonEmptyString(attrs.SL_LAND_PRCL_KEY ?? attrs.SG26_CODE);
    const erfNumber = asNonEmptyString(attrs.PRTY_NMBR) ?? parcelKey ?? 'Unknown';
    const suburb = asNonEmptyString(attrs.OFC_SBRB_NAME) ?? 'Cape Town';
    const zoningCode = asNonEmptyString(attrs.ZONING);

    if (!matchesAllotmentFilter(filters, suburb)) continue;
    if (!matchesZoningFilter(filters, zoningCode ?? '')) continue;

    const recordKey = parcelKey ? `parcel:${parcelKey}` : `parcel:${erfNumber}:${suburb}`;
    if (parcelKey) {
      parcelKeyToRecordKey.set(parcelKey, recordKey);
    }

    records[recordKey] = {
      recordKey,
      erfNumber,
      allotmentArea: suburb,
      fields: {
        zoning: zoningCode,
        legalStatus: asNonEmptyString(attrs.LU_LGL_STS_DSCR),
        wardName: asNonEmptyString(attrs.WARD_NAME),
        streetName: asNonEmptyString(attrs.STR_NAME),
      },
    };
  }

  for (const feature of zoningPageResult.features) {
    // Fail closed: spatial zoning features must carry valid geometry intersecting the AOI
    if (!feature.geometry || !geometryIntersectsAoi(feature.geometry, aoi)) {
      continue;
    }
    const attrs = extractFeatureAttrs(feature);
    const joinKey = asNonEmptyString(attrs.SL_LAND_PRCL_KEY ?? attrs.sl_land_prcl_key);
    const zoneId = asNonEmptyString(
      attrs.OBJECTID ?? attrs.SL_LAND_PRCL_KEY ?? attrs.SG26_CODE ?? feature.id
    );
    const zoningCode = asNonEmptyString(
      attrs.ZONING ??
        attrs.ZONING_CODE ??
        attrs.CODE ??
        attrs.ZONE_CODE ??
        attrs.INT_ZONE_CODE ??
        attrs.ZON_CODE ??
        attrs.LU_IZNG_CD_KEY
    );
    const zoningDescription = asNonEmptyString(
      attrs.INT_ZONE_DESC ?? attrs.ZONE_DESC ?? attrs.DESCRIPTION ?? attrs.ZON_DESC
    );

    if (!matchesZoningFilter(filters, `${zoningCode ?? ''} ${zoningDescription ?? ''}`)) {
      continue;
    }

    // If this zoning feature joins an already-indexed parcel, enrich that parcel record
    // instead of creating a duplicate alert for the same ERF.
    const existingRecordKey = joinKey ? parcelKeyToRecordKey.get(joinKey) : undefined;
    if (existingRecordKey && records[existingRecordKey]) {
      if (zoningCode && !records[existingRecordKey].fields.zoning) {
        records[existingRecordKey].fields.zoning = zoningCode;
      }
      if (zoningDescription) {
        records[existingRecordKey].fields.zoningDescription = zoningDescription;
      }
      continue;
    }

    const erfNumber = asNonEmptyString(attrs.PRTY_NMBR ?? attrs.ERF_NO) ?? zoneId ?? 'Unknown';
    const suburb = asNonEmptyString(attrs.OFC_SBRB_NAME ?? attrs.SUBURB) ?? 'Cape Town';
    if (!matchesAllotmentFilter(filters, suburb)) continue;

    const recordKey = zoneId ? `zoning:${zoneId}` : `zoning:${erfNumber}:${suburb}`;

    records[recordKey] = {
      recordKey,
      erfNumber,
      allotmentArea: suburb,
      fields: {
        zoning: zoningCode,
        zoningDescription,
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

export function createSpatialMonitoringRunCache(
  adapter: SpatialMonitoringDbAdapter,
  erfPageSize = DEFAULT_ERFS_PAGE_SIZE
): SpatialMonitoringRunCache {
  const ownerInfoCache = new Map<string, Promise<SpatialMonitoringOwnerInfo>>();
  const tenantErfsCache = new Map<string, Promise<SpatialErfDoc[]>>();
  const tenantBucketProbeCache = new Map<string, Promise<boolean>>();
  const pageSize = Math.max(1, Math.floor(erfPageSize));

  const getOwnerInfo = (ownerUid: string): Promise<SpatialMonitoringOwnerInfo> => {
    const existing = ownerInfoCache.get(ownerUid);
    if (existing) return existing;
    const promise = adapter
      .getUserDoc(ownerUid)
      .then((userSnap) => {
        if (!userSnap || !userSnap.exists) {
          return { exists: false, tenantId: null };
        }
        const rawTenant = userSnap.data()?.tenantId;
        const tenantId =
          typeof rawTenant === 'string' && rawTenant.trim().length > 0 ? rawTenant.trim() : null;
        return { exists: true, tenantId };
      })
      .catch((err: unknown) => {
        ownerInfoCache.delete(ownerUid);
        throw err;
      });
    ownerInfoCache.set(ownerUid, promise);
    return promise;
  };

  const getTenantErfs = (tenantId: string | null): Promise<SpatialErfDoc[]> => {
    const cacheKey = tenantId === null ? 'null:' : `tenant:${tenantId}`;
    const existing = tenantErfsCache.get(cacheKey);
    if (existing) return existing;

    const loadAllErfs = async (): Promise<SpatialErfDoc[]> => {
      if (adapter.listErfsForTenantPage) {
        const docs: SpatialErfDoc[] = [];
        let cursor: string | undefined;
        const seenCursors = new Set<string>();
        do {
          const page = await adapter.listErfsForTenantPage(tenantId, pageSize, cursor);
          docs.push(...page.docs);
          if (!page.nextCursor || seenCursors.has(page.nextCursor)) {
            break;
          }
          seenCursors.add(page.nextCursor);
          cursor = page.nextCursor;
        } while (cursor);
        return docs;
      }
      if (adapter.getErfsForTenant) {
        return adapter.getErfsForTenant(tenantId);
      }
      return [];
    };

    const promise = loadAllErfs().catch((err: unknown) => {
      tenantErfsCache.delete(cacheKey);
      throw err;
    });
    tenantErfsCache.set(cacheKey, promise);
    return promise;
  };

  const tenantHasSpatialBuckets = (tenantId: string | null): Promise<boolean> => {
    if (!adapter.tenantHasSpatialBucketedErfs) {
      return Promise.resolve(false);
    }
    const cacheKey = tenantId === null ? 'null:' : `tenant:${tenantId}`;
    const existing = tenantBucketProbeCache.get(cacheKey);
    if (existing) return existing;

    const promise = adapter.tenantHasSpatialBucketedErfs(tenantId).catch((err: unknown) => {
      tenantBucketProbeCache.delete(cacheKey);
      throw err;
    });
    tenantBucketProbeCache.set(cacheKey, promise);
    return promise;
  };

  return { getOwnerInfo, getTenantErfs, tenantHasSpatialBuckets };
}

export async function pollErfValuations(
  aoi: SpatialAoi,
  ownerUid: string,
  adapter: SpatialMonitoringDbAdapter,
  erfPageSizeOrPreloaded: number | PollErfValuationsPreloaded = DEFAULT_ERFS_PAGE_SIZE,
  preloadedArg?: PollErfValuationsPreloaded
): Promise<{ records: Record<string, NormalizedRegisterRecord>; ownerTenantId: string | null }> {
  const preloaded =
    typeof erfPageSizeOrPreloaded === 'object' && erfPageSizeOrPreloaded !== null
      ? erfPageSizeOrPreloaded
      : preloadedArg;
  const erfPageSize =
    typeof erfPageSizeOrPreloaded === 'number' ? erfPageSizeOrPreloaded : DEFAULT_ERFS_PAGE_SIZE;

  let ownerTenantId: string | null;
  if (preloaded && (preloaded.ownerResolved || preloaded.ownerExists !== undefined)) {
    if (preloaded.ownerExists === false) {
      // Fail closed when owner user document is missing
      return { records: {}, ownerTenantId: null };
    }
    ownerTenantId = preloaded.ownerTenantId ?? null;
  } else {
    const userSnap = await adapter.getUserDoc(ownerUid);
    if (!userSnap || !userSnap.exists) {
      // Fail closed when owner user document is missing
      return { records: {}, ownerTenantId: null };
    }

    const rawTenant = userSnap.data()?.tenantId;
    ownerTenantId = typeof rawTenant === 'string' && rawTenant.trim() ? rawTenant.trim() : null;
  }

  const records: Record<string, NormalizedRegisterRecord> = {};
  const pageSize = Math.max(1, Math.floor(erfPageSize));

  const processErfDocs = (erfDocs: SpatialErfDoc[]) => {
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
  };

  const tenantCacheKey = ownerTenantId ?? '';
  const loadFallbackTenantErfs = async (): Promise<SpatialErfDoc[]> => {
    if (preloaded?.runCache) {
      return preloaded.runCache.getTenantErfs(ownerTenantId);
    }
    if (preloaded?.tenantErfCache) {
      let pending = preloaded.tenantErfCache.get(tenantCacheKey);
      if (!pending) {
        pending = (async () => {
          if (adapter.listErfsForTenantPage) {
            const docs: SpatialErfDoc[] = [];
            let cursor: string | undefined;
            const seenCursors = new Set<string>();
            do {
              const page = await adapter.listErfsForTenantPage(ownerTenantId, pageSize, cursor);
              docs.push(...page.docs);
              if (!page.nextCursor || seenCursors.has(page.nextCursor)) {
                break;
              }
              seenCursors.add(page.nextCursor);
              cursor = page.nextCursor;
            } while (cursor);
            return docs;
          }
          if (adapter.getErfsForTenant) {
            return adapter.getErfsForTenant(ownerTenantId);
          }
          return [];
        })().catch((err: unknown) => {
          preloaded.tenantErfCache?.delete(tenantCacheKey);
          throw err;
        });
        preloaded.tenantErfCache.set(tenantCacheKey, pending);
      }
      return pending;
    }
    if (adapter.listErfsForTenantPage) {
      const docs: SpatialErfDoc[] = [];
      let cursor: string | undefined;
      const seenCursors = new Set<string>();
      do {
        const page = await adapter.listErfsForTenantPage(ownerTenantId, pageSize, cursor);
        docs.push(...page.docs);
        if (!page.nextCursor || seenCursors.has(page.nextCursor)) {
          break;
        }
        seenCursors.add(page.nextCursor);
        cursor = page.nextCursor;
      } while (cursor);
      return docs;
    }
    if (adapter.getErfsForTenant) {
      return adapter.getErfsForTenant(ownerTenantId);
    }
    return [];
  };

  if (preloaded?.erfDocs) {
    processErfDocs(preloaded.erfDocs);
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
        processErfDocs(bucketedDocs);
      } else if (adapter.tenantHasSpatialBucketedErfs) {
        let hasBuckets: boolean;
        if (preloaded?.runCache?.tenantHasSpatialBuckets) {
          hasBuckets = await preloaded.runCache.tenantHasSpatialBuckets(ownerTenantId);
        } else if (preloaded?.tenantBucketProbeCache) {
          let pendingProbe = preloaded.tenantBucketProbeCache.get(tenantCacheKey);
          if (!pendingProbe) {
            pendingProbe = adapter
              .tenantHasSpatialBucketedErfs(ownerTenantId)
              .catch((err: unknown) => {
                preloaded.tenantBucketProbeCache?.delete(tenantCacheKey);
                throw err;
              });
            preloaded.tenantBucketProbeCache.set(tenantCacheKey, pendingProbe);
          }
          hasBuckets = await pendingProbe;
        } else {
          hasBuckets = await adapter.tenantHasSpatialBucketedErfs(ownerTenantId);
        }
        if (!hasBuckets) {
          processErfDocs(await loadFallbackTenantErfs());
        }
      } else {
        processErfDocs(await loadFallbackTenantErfs());
      }
    } else {
      processErfDocs(await loadFallbackTenantErfs());
    }
  }

  return { records, ownerTenantId };
}

/**
 * Extracts and normalizes spatial monitoring config from a watchlist document,
 * seamlessly supporting both canonical (`spatialAoi`, `monitoredRegisters`,
 * `monitoringCadence`) and legacy (`filters.bbox`, `filters.externalRegisters`)
 * schemas.
 */
export function extractWatchlistMonitoringConfig(
  data: Record<string, unknown>,
  overrides?: WatchlistEvaluationOverrides
): WatchlistMonitoringConfig {
  const filters = (data.filters && typeof data.filters === 'object'
    ? data.filters
    : {}) as Record<string, unknown>;

  const ownerUid = typeof data.ownerUid === 'string' ? data.ownerUid.trim() : '';
  const alertsEnabled = data.alertsEnabled !== false;

  const rawCadence = data.monitoringCadence ?? filters.monitoringCadence;
  let cadence: MonitoringCadence | undefined =
    rawCadence === 'daily' || rawCadence === 'weekly' || rawCadence === 'paused'
      ? rawCadence
      : undefined;

  let rawAoi: unknown;
  let isLegacyBbox = false;

  if (overrides?.spatialAoi !== undefined && overrides.spatialAoi !== null) {
    rawAoi = overrides.spatialAoi;
  } else if (overrides?.bbox !== undefined && overrides.bbox !== null) {
    rawAoi = { type: 'bbox', bbox: overrides.bbox };
    isLegacyBbox = true;
  } else if (data.spatialAoi !== undefined && data.spatialAoi !== null) {
    rawAoi = data.spatialAoi;
  } else if (filters.spatialAoi !== undefined && filters.spatialAoi !== null) {
    rawAoi = filters.spatialAoi;
  } else if (filters.bbox !== undefined && filters.bbox !== null) {
    rawAoi = { type: 'bbox', bbox: filters.bbox };
    isLegacyBbox = true;
  }

  // Legacy watchlists with only `filters.bbox` and no explicit cadence default
  // to daily scheduled monitoring when alerts are enabled.
  if (cadence === undefined && isLegacyBbox && alertsEnabled) {
    cadence = 'daily';
  }

  const rawRegistersOverride =
    overrides?.monitoredRegisters !== undefined
      ? overrides.monitoredRegisters
      : overrides?.externalRegisters;

  let registers: MonitoredRegister[];
  if (rawRegistersOverride !== undefined) {
    registers = normalizeMonitoredRegisters(
      rawRegistersOverride,
      isLegacyBbox ? LEGACY_BBOX_DEFAULT_REGISTERS : []
    );
  } else if (Array.isArray(data.monitoredRegisters) && data.monitoredRegisters.length > 0) {
    registers = normalizeMonitoredRegisters(data.monitoredRegisters);
  } else if (Array.isArray(filters.monitoredRegisters) && filters.monitoredRegisters.length > 0) {
    registers = normalizeMonitoredRegisters(filters.monitoredRegisters);
  } else if (Array.isArray(filters.externalRegisters) && filters.externalRegisters.length > 0) {
    registers = normalizeMonitoredRegisters(filters.externalRegisters);
  } else if (isLegacyBbox) {
    registers = [...LEGACY_BBOX_DEFAULT_REGISTERS];
  } else {
    registers = [];
  }

  return { ownerUid, alertsEnabled, cadence, rawAoi, registers, filters };
}

export async function evaluateWatchlistMonitoring(
  watchlistId: string,
  data: Record<string, unknown> | undefined,
  options: WatchlistEvaluationOptions
): Promise<WatchlistEvaluationResult> {
  if (!data) {
    return {
      watchlistId,
      ownerUid: '',
      skipped: true,
      skipReason: 'missing_document',
      baselineInitialized: false,
      registersChecked: [],
      createdMatchLogs: 0,
      upstreamErrors: [],
    };
  }

  const config = extractWatchlistMonitoringConfig(data, options.overrides);

  if (!config.ownerUid) {
    return {
      watchlistId,
      ownerUid: '',
      skipped: true,
      skipReason: 'missing_owner',
      baselineInitialized: false,
      registersChecked: [],
      createdMatchLogs: 0,
      upstreamErrors: [],
    };
  }

  if (options.mode === 'scheduled') {
    if (!config.alertsEnabled) {
      return {
        watchlistId,
        ownerUid: config.ownerUid,
        skipped: true,
        skipReason: 'alerts_disabled',
        baselineInitialized: false,
        registersChecked: [],
        createdMatchLogs: 0,
        upstreamErrors: [],
      };
    }
    if (!config.cadence || config.cadence === 'paused') {
      return {
        watchlistId,
        ownerUid: config.ownerUid,
        skipped: true,
        skipReason: 'paused',
        baselineInitialized: false,
        registersChecked: [],
        createdMatchLogs: 0,
        upstreamErrors: [],
      };
    }
  } else if (options.mode === 'batch') {
    if (!config.alertsEnabled) {
      return {
        watchlistId,
        ownerUid: config.ownerUid,
        skipped: true,
        skipReason: 'alerts_disabled',
        baselineInitialized: false,
        registersChecked: [],
        createdMatchLogs: 0,
        upstreamErrors: [],
      };
    }
    if (config.cadence === 'paused') {
      return {
        watchlistId,
        ownerUid: config.ownerUid,
        skipped: true,
        skipReason: 'paused',
        baselineInitialized: false,
        registersChecked: [],
        createdMatchLogs: 0,
        upstreamErrors: [],
      };
    }
  }

  if (!config.rawAoi) {
    return {
      watchlistId,
      ownerUid: config.ownerUid,
      skipped: true,
      skipReason: 'no_spatial_area',
      baselineInitialized: false,
      registersChecked: [],
      createdMatchLogs: 0,
      upstreamErrors: [],
    };
  }

  if (config.registers.length === 0) {
    return {
      watchlistId,
      ownerUid: config.ownerUid,
      skipped: true,
      skipReason: 'no_registers',
      baselineInitialized: false,
      registersChecked: [],
      createdMatchLogs: 0,
      upstreamErrors: [],
    };
  }

  const aoiValidation = validateSpatialAoi(config.rawAoi);
  if (!aoiValidation.valid || !aoiValidation.normalized) {
    return {
      watchlistId,
      ownerUid: config.ownerUid,
      skipped: true,
      skipReason: 'invalid_aoi',
      invalidAoi: true,
      invalidAoiError: aoiValidation.error || 'Invalid spatial area of interest.',
      baselineInitialized: false,
      registersChecked: [],
      createdMatchLogs: 0,
      upstreamErrors: [],
    };
  }

  const aoi = aoiValidation.normalized;
  const nowIso = options.nowDate.toISOString();
  const runCache =
    options.runCache ?? createSpatialMonitoringRunCache(options.adapter, options.erfPageSize);

  // Lazily share a single Stage 1 cadastre parcel lookup across building_plans and
  // coct_property_zoning within the same watchlist evaluation.
  let sharedParcelsPromise: Promise<ResolvedParcelQueryResult> | null = null;
  const getSharedParcels = (): Promise<ResolvedParcelQueryResult> => {
    if (!sharedParcelsPromise) {
      sharedParcelsPromise = resolveIntersectingParcels(aoi, {
        fetchImpl: options.fetchImpl,
        timeoutMs: options.timeoutMs,
        maxRecordCount: options.maxRecordCount,
        maxPages: options.maxPages,
        propertyEndpoint: options.endpoints.property,
      });
    }
    return sharedParcelsPromise;
  };

  const registerLastSuccessAt: Partial<Record<MonitoredRegister, string>> = {};

  const registerOutcomes = await Promise.all(
    config.registers.map(async (register) => {
      const snapshotId = buildSnapshotId(watchlistId, register);
      const prevSnapshot = await options.adapter.getSnapshot(snapshotId);
      if (prevSnapshot?.lastSuccessAt) {
        registerLastSuccessAt[register] = prevSnapshot.lastSuccessAt;
      }

      if (
        options.mode === 'scheduled' &&
        !isWatchlistDue(config.cadence, prevSnapshot?.lastSuccessAt, options.nowDate)
      ) {
        return null;
      }

      try {
        let currentRecords: Record<string, NormalizedRegisterRecord> = {};
        let ownerTenantId: string | null = null;
        const pollMeta = { truncated: false };

        if (register === 'building_plans') {
          const preloadedParcels = await getSharedParcels();
          currentRecords = await pollBuildingPlans(aoi, {
            fetchImpl: options.fetchImpl,
            timeoutMs: options.timeoutMs,
            maxRecordCount: options.maxRecordCount,
            maxPages: options.maxPages,
            endpoint: options.endpoints.buildingPlans,
            propertyEndpoint: options.endpoints.property,
            preloadedParcels,
            filters: config.filters,
            meta: pollMeta,
          });
          ownerTenantId = (await runCache.getOwnerInfo(config.ownerUid)).tenantId;
        } else if (register === 'hpoz_gazette') {
          currentRecords = await pollHpozRegister(aoi, {
            fetchImpl: options.fetchImpl,
            timeoutMs: options.timeoutMs,
            maxRecordCount: options.maxRecordCount,
            maxPages: options.maxPages,
            endpoint: options.endpoints.hpoz,
            meta: pollMeta,
          });
          ownerTenantId = (await runCache.getOwnerInfo(config.ownerUid)).tenantId;
        } else if (register === 'coct_property_zoning') {
          // Pass the shared cadastre parcel promise directly so Zoning runs concurrently with Property
          currentRecords = await pollCoctPropertyAndZoning(aoi, {
            fetchImpl: options.fetchImpl,
            timeoutMs: options.timeoutMs,
            maxRecordCount: options.maxRecordCount,
            maxPages: options.maxPages,
            propertyEndpoint: options.endpoints.property,
            zoningEndpoint: options.endpoints.zoning,
            preloadedParcels: getSharedParcels(),
            filters: config.filters,
            meta: pollMeta,
          });
          ownerTenantId = (await runCache.getOwnerInfo(config.ownerUid)).tenantId;
        } else if (register === 'erf_valuations') {
          const ownerInfo = await runCache.getOwnerInfo(config.ownerUid);
          const result = await pollErfValuations(
            aoi,
            config.ownerUid,
            options.adapter,
            options.erfPageSize ?? DEFAULT_ERFS_PAGE_SIZE,
            {
              ownerResolved: true,
              ownerExists: ownerInfo.exists,
              ownerTenantId: ownerInfo.tenantId,
              runCache,
            }
          );
          currentRecords = result.records;
          ownerTenantId = result.ownerTenantId;
        }

        const boundedCurrentRecords = compactAndBoundSnapshotRecords(currentRecords);

        const diffs = computeRegisterDiff(
          watchlistId,
          register,
          prevSnapshot?.records ?? {},
          boundedCurrentRecords,
          nowIso
        );

        const nextSnapshot: MonitorSnapshotDoc = {
          watchlistId,
          ownerUid: config.ownerUid,
          ...(ownerTenantId ? { tenantId: ownerTenantId } : {}),
          register,
          records: boundedCurrentRecords,
          lastRunAt: nowIso,
          lastSuccessAt: nowIso,
          lastError: null,
          status: 'ok',
          ...(pollMeta.truncated ? { truncated: true } : {}),
        };

        return {
          register,
          baselineInitialized: !prevSnapshot,
          ownerTenantId,
          diffs,
          pendingSnapshot: { snapshotId, snapshot: nextSnapshot },
          truncated: pollMeta.truncated,
          upstreamError: null as string | null,
        };
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Upstream register polling failed';
        // Preserve prior baseline snapshot records and lastSuccessAt on failure and emit zero false alerts
        const preservedSnapshot: MonitorSnapshotDoc = {
          watchlistId,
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
          await options.adapter.saveSnapshot(snapshotId, preservedSnapshot);
        } catch (snapshotErr: unknown) {
          console.error(
            `[spatialMonitoringCore] Failed to persist error snapshot ${snapshotId}:`,
            snapshotErr instanceof Error ? snapshotErr.message : snapshotErr
          );
        }

        return {
          register,
          baselineInitialized: false,
          ownerTenantId: null as string | null,
          diffs: [] as RegisterDiffItem[],
          pendingSnapshot: null as { snapshotId: string; snapshot: MonitorSnapshotDoc } | null,
          truncated: false,
          upstreamError: `${register}: ${message}`,
        };
      }
    })
  );

  const registersChecked: MonitoredRegister[] = [];
  const truncatedRegisters: MonitoredRegister[] = [];
  const upstreamErrors: string[] = [];
  let baselineInitialized = false;
  const candidateEntries: Array<{ diff: RegisterDiffItem; ownerTenantId: string | null }> = [];
  const pendingSnapshots: Array<{
    register: MonitoredRegister;
    snapshotId: string;
    snapshot: MonitorSnapshotDoc;
  }> = [];

  for (const outcome of registerOutcomes) {
    if (!outcome) continue;
    registersChecked.push(outcome.register);
    if (outcome.baselineInitialized) {
      baselineInitialized = true;
    }
    if (outcome.upstreamError) {
      upstreamErrors.push(outcome.upstreamError);
      continue;
    }
    if (outcome.truncated) {
      truncatedRegisters.push(outcome.register);
    }
    if (outcome.pendingSnapshot) {
      pendingSnapshots.push({
        register: outcome.register,
        snapshotId: outcome.pendingSnapshot.snapshotId,
        snapshot: outcome.pendingSnapshot.snapshot,
      });
    }
    for (const diff of outcome.diffs) {
      candidateEntries.push({ diff, ownerTenantId: outcome.ownerTenantId });
    }
  }

  let createdMatchLogs = 0;
  if (candidateEntries.length > 0) {
    if (options.adapter.createMatchLogIfAbsent) {
      const seenHashes = new Set<string>();
      for (const { diff, ownerTenantId } of candidateEntries) {
        if (seenHashes.has(diff.changeHash)) {
          continue;
        }
        seenHashes.add(diff.changeHash);
        const entry: Record<string, unknown> = {
          watchlistId,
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
        if (options.adapter.hasMatchLogByHash) {
          const legacyExists = await options.adapter.hasMatchLogByHash(
            watchlistId,
            diff.changeHash
          );
          if (legacyExists) {
            continue;
          }
        }
        const docId = buildMatchLogDocId(watchlistId, diff.changeHash);
        const created = await options.adapter.createMatchLogIfAbsent(docId, entry);
        if (created) {
          createdMatchLogs += 1;
        }
      }
    } else {
      const existingHashes = await options.adapter.getExistingChangeHashes(watchlistId);
      const seenHashes = new Set<string>(existingHashes);
      const newMatchLogs: Array<Record<string, unknown>> = [];

      for (const { diff, ownerTenantId } of candidateEntries) {
        if (seenHashes.has(diff.changeHash)) {
          continue;
        }
        seenHashes.add(diff.changeHash);
        const entry: Record<string, unknown> = {
          watchlistId,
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
        newMatchLogs.push(entry);
      }

      if (newMatchLogs.length > 0) {
        await options.adapter.commitMatchLogs(newMatchLogs);
        createdMatchLogs = newMatchLogs.length;
      }
    }
  }

  for (const { register, snapshotId, snapshot } of pendingSnapshots) {
    await options.adapter.saveSnapshot(snapshotId, snapshot);
    registerLastSuccessAt[register] = nowIso;
  }

  return {
    watchlistId,
    ownerUid: config.ownerUid,
    skipped: false,
    baselineInitialized,
    registersChecked,
    ...(truncatedRegisters.length > 0 ? { truncatedRegisters } : {}),
    createdMatchLogs,
    upstreamErrors,
    registerLastSuccessAt,
  };
}

export async function mapWithConcurrency<T, R>(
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
