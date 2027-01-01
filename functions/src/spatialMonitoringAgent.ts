/**
 * ============================================================
 * FILE: functions/src/spatialMonitoringAgent.ts
 * PURPOSE:
 *   Scheduled Firebase v2 Cloud Function (`onSchedule`) that turns saved
 *   CapeWise watchlists with spatial Areas of Interest (AOIs) into
 *   autonomous monitoring agents across City of Cape Town registers and
 *   tenant-scoped Firestore `erfs` valuation records.
 *
 * RESPONSIBILITIES:
 *   - Evaluate active, due watchlists according to `monitoringCadence`
 *     (`daily`, `weekly`, or `paused`) with bounded concurrency
 *   - Validate all AOI coordinates in EPSG:4326 and reject Null Island [0, 0]
 *     before making any upstream FeatureServer request
 *   - Enforce strict outbound host allowlist (`services6.arcgis.com` and
 *     `esapqa.capetown.gov.za`), feature page cap (`resultRecordCount <= 200`),
 *     and per-request timeouts (8–12s)
 *   - Poll CoCT Building Plan Approvals, live HPOZ gazettes, CoCT Property &
 *     Zoning FeatureServers, and tenant-scoped Firestore `erfs` valuations
 *   - Persist per-watchlist register baselines in
 *     `watchlist_monitor_snapshots/{snapshotId}` and preserve prior baselines
 *     on upstream failures without emitting false alerts
 *   - Compute deterministic diffs (`changeSummary`, SHA-256 `changeHash`) and
 *     deduplicate `match_logs` writes by `(watchlistId, changeHash)`
 *   - Enforce multi-tenant isolation by verifying `/users/{ownerUid}.tenantId`
 *     before matching tenant-scoped `erfs` (never `.where('tenantId')` on watchlists)
 *
 * ARCHITECTURE ROLE:
 *   Scheduled Cloud Function re-exported from `functions/src/index.ts`.
 *   Self-contained inside `functions/src/` with zero cross-root imports.
 *
 * KEY ELEMENTS:
 *   - scheduledSpatialMonitoringAgent — Firebase v2 `onSchedule` trigger
 *   - runScheduledSpatialMonitoring — testable orchestrator with DI
 *   - assertAllowedOutboundHost, isWatchlistDue, computeRegisterDiff
 *   - pollBuildingPlans, pollHpozRegister, pollCoctPropertyAndZoning, pollErfValuations
 *
 * DEPENDENCIES:
 *   - node:crypto (SHA-256 deterministic change hashing)
 *   - firebase-functions/v2/scheduler (onSchedule)
 *   - firebase-admin/firestore (Firestore type)
 *   - ./admin (getAdminDb)
 *   - ./spatialMonitoringGeometry
 *
 * DATA FLOW:
 *   Input:
 *     Scheduled Cloud Scheduler trigger -> Firestore `watchlists`, `/users/{ownerUid}`,
 *     `watchlist_monitor_snapshots`, `erfs`, and verified CoCT FeatureServers
 *   Output:
 *     Updated `watchlist_monitor_snapshots/{snapshotId}` baselines and deduplicated
 *     unread `match_logs` documents with `sourceRegister`, `changeSummary`,
 *     `changeHash`, and `retrievedAt`
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Hardened monitoring with deterministic `match_logs` document IDs,
 *     commit-before-snapshot ordering, isolated catch-block snapshot error writes,
 *     and compacted/size-bounded `watchlist_monitor_snapshots` documents.
 *   - 2026-12-30: Deferred match_logs hash reads until diffs exist, added run-scoped
 *     promise caches for user/tenant erfs, projected Firestore queries with .select(),
 *     and parallelized per-watchlist register polling via Promise.all.
 *   - 2026-12-29: Initial implementation of scheduled spatial monitoring agents.
 *   - 2026-12-30: Gated `scheduledSpatialMonitoringAgent` behind opt-in
 *     `ENABLE_CLOUD_FUNCTION_SPATIAL_MONITOR=true` so only one scheduler polls
 *     CoCT registers while Express batch monitoring is active.
 *
 * AI AGENT NOTES:
 *   - Never query `.where('tenantId', ...)` on `watchlists`; watchlists are `ownerUid`-scoped.
 *   - Never include VALUATION/MARKET_VALUATION in CoCT Property FeatureServer outFields.
 *   - Always preserve prior `records` in `watchlist_monitor_snapshots` when an upstream fails.
 * ============================================================
 */

import { createHash } from 'node:crypto';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import type { Firestore } from 'firebase-admin/firestore';
import { getAdminDb } from './admin';
import {
  aoiToEsriPolygonGeometry,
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

export interface SpatialMonitoringDbAdapter {
  getWatchlists: () => Promise<SpatialWatchlistDoc[]>;
  getUserDoc: (uid: string) => Promise<SpatialUserDoc>;
  getSnapshot: (snapshotId: string) => Promise<MonitorSnapshotDoc | null>;
  saveSnapshot: (snapshotId: string, snapshot: MonitorSnapshotDoc) => Promise<void>;
  getErfsForTenant: (tenantId: string | null) => Promise<SpatialErfDoc[]>;
  getExistingChangeHashes: (watchlistId: string) => Promise<Set<string>>;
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

export interface PollErfValuationsPreloaded {
  ownerExists: boolean;
  ownerTenantId: string | null;
  erfDocs?: SpatialErfDoc[];
}

export async function pollErfValuations(
  aoi: SpatialAoi,
  ownerUid: string,
  adapter: SpatialMonitoringDbAdapter,
  preloaded?: PollErfValuationsPreloaded
): Promise<{ records: Record<string, NormalizedRegisterRecord>; ownerTenantId: string | null }> {
  let ownerTenantId: string | null;
  let erfDocs: SpatialErfDoc[];

  if (preloaded) {
    if (!preloaded.ownerExists) {
      // Fail closed when owner user document is missing
      return { records: {}, ownerTenantId: null };
    }
    ownerTenantId = preloaded.ownerTenantId;
    erfDocs = preloaded.erfDocs ?? (await adapter.getErfsForTenant(ownerTenantId));
  } else {
    const userSnap = await adapter.getUserDoc(ownerUid);
    if (!userSnap || !userSnap.exists) {
      // Fail closed when owner user document is missing
      return { records: {}, ownerTenantId: null };
    }

    const rawTenant = userSnap.data()?.tenantId;
    ownerTenantId = typeof rawTenant === 'string' && rawTenant.trim() ? rawTenant.trim() : null;
    erfDocs = await adapter.getErfsForTenant(ownerTenantId);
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

function extractWatchlistMonitoringConfig(data: Record<string, unknown>): {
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

  const watchlistDocs = await adapter.getWatchlists();

  // Run-scoped promise caches shared across all concurrent watchlists and parallel registers
  const ownerInfoCache = new Map<string, Promise<{ exists: boolean; tenantId: string | null }>>();
  const tenantErfsCache = new Map<string, Promise<SpatialErfDoc[]>>();

  const getOwnerInfo = (
    ownerUid: string
  ): Promise<{ exists: boolean; tenantId: string | null }> => {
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
    const promise = adapter.getErfsForTenant(tenantId).catch((err: unknown) => {
      tenantErfsCache.delete(cacheKey);
      throw err;
    });
    tenantErfsCache.set(cacheKey, promise);
    return promise;
  };

  await mapWithConcurrency(watchlistDocs, maxConcurrent, async (doc) => {
    const data = doc.data();
    if (!data) {
      summary.skippedWatchlists += 1;
      return;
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
      summary.skippedWatchlists += 1;
      return;
    }

    const aoiValidation = validateSpatialAoi(config.rawAoi);
    if (!aoiValidation.valid || !aoiValidation.normalized) {
      summary.invalidAoiWatchlists += 1;
      return;
    }

    const aoi = aoiValidation.normalized;
    summary.evaluatedWatchlists += 1;

    const registerOutcomes = await Promise.all(
      config.registers.map(async (register) => {
        const snapshotId = buildSnapshotId(doc.id, register);
        const prevSnapshot = await adapter.getSnapshot(snapshotId);

        if (!isWatchlistDue(config.cadence, prevSnapshot?.lastSuccessAt, nowDate)) {
          return null;
        }

        try {
          let currentRecords: Record<string, NormalizedRegisterRecord> = {};
          let ownerTenantId: string | null = null;

          if (register === 'building_plans') {
            currentRecords = await pollBuildingPlans(aoi, {
              fetchImpl,
              timeoutMs,
              maxRecordCount,
              endpoint: endpoints.buildingPlans,
            });
            ownerTenantId = (await getOwnerInfo(config.ownerUid)).tenantId;
          } else if (register === 'hpoz_gazette') {
            currentRecords = await pollHpozRegister(aoi, {
              fetchImpl,
              timeoutMs,
              maxRecordCount,
              endpoint: endpoints.hpoz,
            });
            ownerTenantId = (await getOwnerInfo(config.ownerUid)).tenantId;
          } else if (register === 'coct_property_zoning') {
            currentRecords = await pollCoctPropertyAndZoning(aoi, {
              fetchImpl,
              timeoutMs,
              maxRecordCount,
              propertyEndpoint: endpoints.property,
              zoningEndpoint: endpoints.zoning,
            });
            ownerTenantId = (await getOwnerInfo(config.ownerUid)).tenantId;
          } else if (register === 'erf_valuations') {
            const ownerInfo = await getOwnerInfo(config.ownerUid);
            const erfDocs = ownerInfo.exists ? await getTenantErfs(ownerInfo.tenantId) : [];
            const result = await pollErfValuations(aoi, config.ownerUid, adapter, {
              ownerExists: ownerInfo.exists,
              ownerTenantId: ownerInfo.tenantId,
              erfDocs,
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

          return {
            ownerTenantId,
            diffs,
            pendingSnapshot: { snapshotId, snapshot: nextSnapshot },
          };
        } catch (err: unknown) {
          summary.upstreamErrors += 1;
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
          return null;
        }
      })
    );

    const candidateEntries: Array<{ diff: RegisterDiffItem; ownerTenantId: string | null }> = [];
    const pendingSnapshots: Array<{ snapshotId: string; snapshot: MonitorSnapshotDoc }> = [];
    for (const outcome of registerOutcomes) {
      if (!outcome) {
        continue;
      }
      pendingSnapshots.push(outcome.pendingSnapshot);
      for (const diff of outcome.diffs) {
        candidateEntries.push({ diff, ownerTenantId: outcome.ownerTenantId });
      }
    }

    if (candidateEntries.length > 0) {
      const existingHashes = await adapter.getExistingChangeHashes(doc.id);
      const seenHashes = new Set<string>(existingHashes);
      const newMatchLogs: Array<Record<string, unknown>> = [];

      for (const { diff, ownerTenantId } of candidateEntries) {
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
        newMatchLogs.push(entry);
      }

      if (newMatchLogs.length > 0) {
        await adapter.commitMatchLogs(newMatchLogs);
        summary.alertsWritten += newMatchLogs.length;
      }
    }

    for (const { snapshotId, snapshot } of pendingSnapshots) {
      await adapter.saveSnapshot(snapshotId, snapshot);
    }
  });

  return summary;
}

export const ENABLE_CLOUD_FUNCTION_SPATIAL_MONITOR_ENV =
  'ENABLE_CLOUD_FUNCTION_SPATIAL_MONITOR';

export interface ScheduledTriggerOutcome {
  skipped: boolean;
  reason?: 'express_batch_scheduler_active';
  summary?: MonitoringRunSummary;
}

export function isCloudFunctionSpatialMonitorEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  return env[ENABLE_CLOUD_FUNCTION_SPATIAL_MONITOR_ENV]?.trim().toLowerCase() === 'true';
}

export async function executeScheduledSpatialMonitoringTrigger(
  deps: SpatialMonitoringDeps = {},
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<ScheduledTriggerOutcome> {
  if (!isCloudFunctionSpatialMonitorEnabled(env)) {
    console.info(
      `Skipping scheduledSpatialMonitoringAgent: Express batch monitoring is the active scheduler (set ${ENABLE_CLOUD_FUNCTION_SPATIAL_MONITOR_ENV}=true to re-enable Cloud Function polling).`
    );
    return {
      skipped: true,
      reason: 'express_batch_scheduler_active',
    };
  }

  const summary = await runScheduledSpatialMonitoring(deps);
  return {
    skipped: false,
    summary,
  };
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
    await executeScheduledSpatialMonitoringTrigger();
  }
);
