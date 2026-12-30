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
 *   - 2026-12-29: Enforced PLAN_CATALOG maxWatchlists and monitorCadence limits via
 *     SubscriptionStore, raising WatchlistMonitorPlanUpgradeError (PLAN_UPGRADE_REQUIRED)
 *     when Free Pilot workspaces exceed tier quotas or request daily monitoring.
 *   - 2026-12-29: Initial implementation for Express bbox watchlist monitoring.
 *
 * AI AGENT NOTES:
 *   - Never trust client-supplied ownerUid or tenantId; always resolve owner
 *     tenant membership from `/users/{ownerUid}`.
 *   - Keep upstream timeouts bounded at 8,000 ms so Express workers never stall.
 * ============================================================
 */

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { validateWgs84Bbox, type Wgs84Bbox } from '../../utils/coordinateGuards.ts';
import {
  queryBuildingPlanApprovalsInBbox,
  type BuildingPlanBboxRecord,
} from '../../services/planning/developmentPrecedentService.ts';
import {
  COCT_FEATURE_ENDPOINTS,
  queryFeatureServer,
} from '../../agent-core/tools/arcGisQuery.ts';
import {
  PLAN_CATALOG,
  isWatchlistCadenceAllowed,
  type PlanMonitorCadence,
  type WatchlistScheduleCadence,
} from '../../services/billing/planCatalog.ts';
import { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import {
  isPlanTier,
  isSubscriptionEntitledForPeriod,
  type PlanTier,
  type SubscriptionRecord,
} from '../../services/billing/types.ts';

export type WatchlistRegisterName = 'building_plans' | 'zoning';

export const WATCHLIST_MONITOR_UPSTREAM_TIMEOUT_MS = 8_000;
export const WATCHLIST_MONITOR_DEFAULT_BATCH_LIMIT = 20;
export const WATCHLIST_MONITOR_MAX_BATCH_LIMIT = 50;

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

export class WatchlistMonitorPlanUpgradeError extends Error {
  public readonly code = 'PLAN_UPGRADE_REQUIRED';
  public readonly planId: PlanTier;
  public readonly maxWatchlists: number | null;
  public readonly monitorCadence: PlanMonitorCadence;

  public constructor(
    message: string,
    details: {
      planId: PlanTier;
      maxWatchlists: number | null;
      monitorCadence: PlanMonitorCadence;
    },
  ) {
    super(message);
    this.name = 'WatchlistMonitorPlanUpgradeError';
    this.planId = details.planId;
    this.maxWatchlists = details.maxWatchlists;
    this.monitorCadence = details.monitorCadence;
  }
}

export interface StoredWatchlistFilters {
  bbox?: unknown;
  externalRegisters?: unknown;
  allotmentArea?: string;
  allotmentAreas?: string[];
  zoning?: string;
  zonings?: string[];
  monitoringCadence?: WatchlistScheduleCadence;
  [key: string]: unknown;
}

export interface StoredWatchlist {
  id: string;
  ownerUid: string;
  name: string;
  alertsEnabled: boolean;
  filters: StoredWatchlistFilters;
  monitoringCadence?: WatchlistScheduleCadence;
  createdAt?: string;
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
  getSubscription?: (tenantId: string) => Promise<SubscriptionRecord | null>;
  getMonitorState: (watchlistId: string) => Promise<WatchlistMonitorStateDoc | null>;
  saveMonitorState: (state: WatchlistMonitorStateDoc) => Promise<void>;
  commitMatchLogs: (entries: MonitorMatchLogEntry[]) => Promise<void>;
}

export interface WatchlistMonitorDeps {
  store: WatchlistMonitorStore;
  subscriptionStore?: Pick<SubscriptionStore, 'getSubscription'>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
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
  monitoringCadence?: unknown;
  isSuperAdmin?: boolean;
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

function sha256Hex(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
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
    const hash = sha256Hex({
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
      const hash = sha256Hex({
        recordId,
        erfNumber,
        zoneCode,
        zoneDesc,
        suburb,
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

  const prevState = await deps.store.getMonitorState(watchlist.id);
  const previousHashes: Record<string, string> = { ...(prevState?.recordHashes ?? {}) };
  const mergedHashes: Record<string, string> = { ...previousHashes };
  const allChanges: DetectedRegisterChange[] = [];
  const upstreamErrors: string[] = [];

  if (registers.includes('building_plans')) {
    const bpRes = await detectBuildingPlanChanges(bbox, watchlist.filters ?? {}, previousHashes, {
      fetchImpl,
      now,
      timeoutMs,
    });
    if (bpRes.upstreamError) {
      upstreamErrors.push(bpRes.upstreamError);
    } else {
      Object.assign(mergedHashes, bpRes.nextHashes);
      allChanges.push(...bpRes.changes);
    }
  }

  if (registers.includes('zoning')) {
    const zRes = await detectZoningChanges(bbox, watchlist.filters ?? {}, previousHashes, {
      fetchImpl,
      now,
      timeoutMs,
    });
    if (zRes.upstreamError) {
      upstreamErrors.push(zRes.upstreamError);
    } else {
      Object.assign(mergedHashes, zRes.nextHashes);
      allChanges.push(...zRes.changes);
    }
  }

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
    recordHashes: mergedHashes,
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

function parseWatchlistCadence(raw: unknown): WatchlistScheduleCadence | undefined {
  if (raw === 'daily' || raw === 'weekly' || raw === 'paused') {
    return raw;
  }
  return undefined;
}

function getWatchlistCadence(wl: StoredWatchlist): WatchlistScheduleCadence | undefined {
  return parseWatchlistCadence(wl.monitoringCadence ?? wl.filters?.monitoringCadence);
}

function sortWatchlistsDeterministically(watchlists: StoredWatchlist[]): StoredWatchlist[] {
  return [...watchlists].sort((a, b) => {
    const aCreated = a.createdAt ?? '';
    const bCreated = b.createdAt ?? '';
    if (aCreated !== bCreated) {
      return aCreated.localeCompare(bCreated);
    }
    return a.id.localeCompare(b.id);
  });
}

async function resolveOwnerPlanTier(
  ownerUid: string,
  deps: WatchlistMonitorDeps,
  nowMs: number,
  isSuperAdmin?: boolean,
): Promise<{ planId: PlanTier; tenantId: string | null }> {
  const tenantId = await deps.store.getUserTenantId(ownerUid);
  if (isSuperAdmin) {
    return { planId: 'enterprise', tenantId };
  }
  if (!tenantId) {
    return { planId: 'free', tenantId: null };
  }
  const getSubscription = deps.subscriptionStore
    ? (id: string) => deps.subscriptionStore!.getSubscription(id)
    : deps.store.getSubscription;
  if (!getSubscription) {
    return { planId: 'free', tenantId };
  }
  const subscription = await getSubscription(tenantId);
  if (
    subscription &&
    isPlanTier(subscription.planId) &&
    isSubscriptionEntitledForPeriod(subscription, nowMs)
  ) {
    return { planId: subscription.planId, tenantId };
  }
  return { planId: 'free', tenantId };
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

  const nowFn = deps.now ?? (() => new Date());
  const { planId } = await resolveOwnerPlanTier(
    ownerUid,
    deps,
    nowFn().getTime(),
    request.isSuperAdmin,
  );
  const plan = PLAN_CATALOG[planId];
  const proPlan = PLAN_CATALOG.pro;

  const requestedCadence = parseWatchlistCadence(request.monitoringCadence);
  if (requestedCadence && !isWatchlistCadenceAllowed(planId, requestedCadence)) {
    throw new WatchlistMonitorPlanUpgradeError(
      `Daily automated watchlist alerts require ${proPlan.name} (R${proPlan.monthlyPriceZar}/mo) or higher. Your ${plan.name} plan supports manual checks and weekly previews.`,
      {
        planId,
        maxWatchlists: plan.maxWatchlists,
        monitorCadence: plan.monitorCadence,
      },
    );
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
    const wlCadence = getWatchlistCadence(wl);
    if (wlCadence && !isWatchlistCadenceAllowed(planId, wlCadence)) {
      throw new WatchlistMonitorPlanUpgradeError(
        `Daily automated watchlist alerts require ${proPlan.name} (R${proPlan.monthlyPriceZar}/mo) or higher. Switch this watchlist to weekly or upgrade your plan.`,
        {
          planId,
          maxWatchlists: plan.maxWatchlists,
          monitorCadence: plan.monitorCadence,
        },
      );
    }
    if (plan.maxWatchlists !== null) {
      const ownerWatchlists = sortWatchlistsDeterministically(
        await deps.store.getWatchlistsByOwner(ownerUid),
      );
      const rank = ownerWatchlists.findIndex((item) => item.id === wl.id);
      if (rank >= plan.maxWatchlists || (rank === -1 && ownerWatchlists.length >= plan.maxWatchlists)) {
        throw new WatchlistMonitorPlanUpgradeError(
          `Your ${plan.name} plan allows up to ${plan.maxWatchlists} active ${plan.maxWatchlists === 1 ? 'watchlist' : 'watchlists'}. Upgrade to ${proPlan.name} (R${proPlan.monthlyPriceZar}/mo) for up to ${proPlan.maxWatchlists} watchlists with daily alerts.`,
          {
            planId,
            maxWatchlists: plan.maxWatchlists,
            monitorCadence: plan.monitorCadence,
          },
        );
      }
    }
    targetWatchlists = [wl];
  } else {
    const ownerWatchlists = sortWatchlistsDeterministically(
      await deps.store.getWatchlistsByOwner(ownerUid),
    );
    if (plan.maxWatchlists !== null && ownerWatchlists.length > plan.maxWatchlists) {
      throw new WatchlistMonitorPlanUpgradeError(
        `Your ${plan.name} plan allows up to ${plan.maxWatchlists} active ${plan.maxWatchlists === 1 ? 'watchlist' : 'watchlists'}. Upgrade to ${proPlan.name} (R${proPlan.monthlyPriceZar}/mo) for up to ${proPlan.maxWatchlists} watchlists with daily alerts.`,
        {
          planId,
          maxWatchlists: plan.maxWatchlists,
          monitorCadence: plan.monitorCadence,
        },
      );
    }
    for (const wl of ownerWatchlists) {
      const wlCadence = getWatchlistCadence(wl);
      if (wlCadence && !isWatchlistCadenceAllowed(planId, wlCadence)) {
        throw new WatchlistMonitorPlanUpgradeError(
          `Daily automated watchlist alerts require ${proPlan.name} (R${proPlan.monthlyPriceZar}/mo) or higher. Switch your watchlist to weekly or upgrade your plan.`,
          {
            planId,
            maxWatchlists: plan.maxWatchlists,
            monitorCadence: plan.monitorCadence,
          },
        );
      }
    }
    targetWatchlists = ownerWatchlists;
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
  const rawLimit = typeof request.limit === 'number' && Number.isFinite(request.limit)
    ? Math.floor(request.limit)
    : WATCHLIST_MONITOR_DEFAULT_BATCH_LIMIT;
  const limit = Math.min(Math.max(1, rawLimit), WATCHLIST_MONITOR_MAX_BATCH_LIMIT);

  const { watchlists, nextCursor } = await deps.store.listAlertEnabledWatchlistsBatch(
    limit,
    request.cursor,
  );

  const nowFn = deps.now ?? (() => new Date());
  const nowMs = nowFn().getTime();
  const planCache = new Map<string, { planId: PlanTier; tenantId: string | null }>();
  const evaluatedByScope = new Map<string, number>();

  const results: WatchlistCheckResult[] = [];
  const errors: Array<{ watchlistId: string; error: string }> = [];
  let createdMatchLogs = 0;

  for (const wl of watchlists) {
    try {
      let resolved = planCache.get(wl.ownerUid);
      if (!resolved) {
        resolved = await resolveOwnerPlanTier(wl.ownerUid, deps, nowMs);
        planCache.set(wl.ownerUid, resolved);
      }
      const plan = PLAN_CATALOG[resolved.planId];
      const scopeKey = resolved.tenantId ? `tenant:${resolved.tenantId}` : `owner:${wl.ownerUid}`;
      const usedCount = evaluatedByScope.get(scopeKey) ?? 0;

      if (plan.maxWatchlists !== null && usedCount >= plan.maxWatchlists) {
        results.push({
          watchlistId: wl.id,
          ownerUid: wl.ownerUid,
          skipped: true,
          skipReason: 'plan_quota_exceeded',
          registersChecked: [],
          createdMatchLogs: 0,
          upstreamErrors: [],
        });
        continue;
      }

      const wlCadence = getWatchlistCadence(wl);
      if (wlCadence && !isWatchlistCadenceAllowed(resolved.planId, wlCadence)) {
        results.push({
          watchlistId: wl.id,
          ownerUid: wl.ownerUid,
          skipped: true,
          skipReason: 'plan_cadence_restricted',
          registersChecked: [],
          createdMatchLogs: 0,
          upstreamErrors: [],
        });
        continue;
      }

      evaluatedByScope.set(scopeKey, usedCount + 1);
      const result = await evaluateWatchlist(wl, undefined, undefined, deps);
      results.push(result);
      createdMatchLogs += result.createdMatchLogs;
    } catch (err) {
      errors.push({
        watchlistId: wl.id,
        error: err instanceof Error ? err.message : 'Failed to evaluate watchlist.',
      });
    }
  }

  return {
    processed: watchlists.length,
    createdMatchLogs,
    nextCursor,
    results,
    errors,
  };
}

function toStoredWatchlist(id: string, data: Record<string, unknown> | undefined): StoredWatchlist {
  const raw = data ?? {};
  const filters = (raw.filters && typeof raw.filters === 'object'
    ? raw.filters
    : {}) as StoredWatchlistFilters;
  const monitoringCadence = parseWatchlistCadence(
    raw.monitoringCadence ?? filters.monitoringCadence,
  );
  return {
    id,
    ownerUid: typeof raw.ownerUid === 'string' ? raw.ownerUid.trim() : '',
    name: typeof raw.name === 'string' ? raw.name : 'Watchlist',
    alertsEnabled: Boolean(raw.alertsEnabled),
    filters,
    ...(monitoringCadence ? { monitoringCadence } : {}),
    ...(typeof raw.createdAt === 'string' ? { createdAt: raw.createdAt } : {}),
  };
}

export function createFirestoreWatchlistMonitorStore(db: Firestore): WatchlistMonitorStore {
  const tenantCache = new Map<string, string | null>();
  const subscriptionCache = new Map<string, SubscriptionRecord | null>();
  const subscriptionStore = new SubscriptionStore({ db: db as unknown as { collection: (name: string) => { doc: (id: string) => any }; runTransaction: <T>(fn: (tx: any) => Promise<T>) => Promise<T> } });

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
        .orderBy('__name__')
        .limit(limit + 1);

      if (cursor && cursor.trim()) {
        const cursorSnap = await db.collection('watchlists').doc(cursor.trim()).get();
        if (cursorSnap.exists) {
          queryRef = queryRef.startAfter(cursorSnap);
        }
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

    getSubscription: async (tenantId: string) => {
      if (subscriptionCache.has(tenantId)) {
        return subscriptionCache.get(tenantId) ?? null;
      }
      const sub = await subscriptionStore.getSubscription(tenantId);
      subscriptionCache.set(tenantId, sub);
      return sub;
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
      await db.collection('watchlist_monitor_state').doc(state.watchlistId).set(state, { merge: true });
    },

    commitMatchLogs: async (entries: MonitorMatchLogEntry[]) => {
      const CHUNK_SIZE = 500;
      for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
        const chunk = entries.slice(i, i + CHUNK_SIZE);
        const batch = db.batch();
        for (const entry of chunk) {
          const ref = db.collection('match_logs').doc();
          batch.set(ref, entry);
        }
        await batch.commit();
      }
    },
  };
}
